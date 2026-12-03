import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type CardType, type ChoiceFields, InvalidCard, validateFields } from "./cards.ts";

/**
 * waiting: nobody has answered. chosen: an option was tapped. answered: the Member wrote their own answer. A Card never
 * leaves a settled status, so a second answer changes nothing.
 */
export type CardStatus = "waiting" | "chosen" | "answered";

export type Card = {
	id: string;
	type: CardType;
	/** The conversation the Card appears in. Never shown to clients. */
	thread: string;
	botId: string;
	/** The Members who may answer it: one Member when the Bot addressed it, both in a shared thread otherwise. */
	addressees: string[];
	fields: ChoiceFields;
	status: CardStatus;
	createdAt: string;
	resolvedAt?: string;
	resolvedBy?: string;
	/** Index of the option tapped on a Choice Card. */
	choice?: number;
	/** The Member's own typed answer, when they wrote one instead of tapping an option. */
	answer?: string;
	/** Set when the Card is made and removed once its push has gone out. A restart sends every push still marked (ADR 0014). */
	unannounced?: true;
	/** Set with an answer and removed once the Bot has it. A restart delivers every answer still marked (ADR 0013). */
	undelivered?: true;
};

/** Most Cards that may wait for one Member, so a Bot cannot bury the Member in them. */
export const MAX_WAITING = 20;

/**
 * Cards kept in `<dataDir>/cards.json`. Cards are Hamkey records addressed to Members across threads, which a
 * conversation's own documents cannot answer, so they live beside the other file stores (ADR 0008).
 */
export class CardStore {
	readonly #file: string;
	#loading: Promise<Card[]> | undefined;
	#writes: Promise<unknown> = Promise.resolve();
	readonly #listeners = new Set<(card: Card) => void>();

	constructor(dataDir: string) {
		this.#file = join(dataDir, "cards.json");
	}

	#load(): Promise<Card[]> {
		this.#loading ??= readFile(this.#file, "utf8").then(
			(raw) => JSON.parse(raw) as Card[],
			(error) => {
				if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
				throw error;
			},
		);
		this.#loading.catch(() => (this.#loading = undefined));
		return this.#loading;
	}

	/** Runs one change at a time and writes the file before the change is visible to callers. */
	#change<T>(change: (cards: Card[]) => T): Promise<T> {
		const run = this.#writes.then(async () => {
			const cards = await this.#load();
			const next = [...cards];
			const result = change(next);
			if (next.length === cards.length && next.every((c, i) => c === cards[i])) return result;
			await mkdir(join(this.#file, ".."), { recursive: true });
			await writeFile(`${this.#file}.tmp`, JSON.stringify(next, null, 2));
			await rename(`${this.#file}.tmp`, this.#file);
			this.#loading = Promise.resolve(next);
			return result;
		});
		this.#writes = run.catch(() => {});
		return run;
	}

	/**
	 * Validates against the catalog and stores a waiting Card. Throws `InvalidCard` if the fields are not allowed or a
	 * Member has too many waiting. The same `id` returns the Card already made, so a rerun after a crash adds nothing.
	 */
	async create(input: { id: string; type: CardType; thread: string; botId: string; addressees: string[]; fields: unknown }): Promise<Card> {
		const fields = validateFields(input.type, input.fields);
		if (input.addressees.length === 0) throw new InvalidCard("A Card needs someone to answer it.");
		let made: Card | undefined;
		const card = await this.#change((cards) => {
			const existing = cards.find((c) => c.id === input.id);
			if (existing !== undefined) return existing;
			for (const member of input.addressees) {
				if (cards.filter((c) => c.status === "waiting" && c.addressees.includes(member)).length >= MAX_WAITING) {
					throw new InvalidCard("Too many Cards are already waiting for an answer. Wait for the Member to deal with them.");
				}
			}
			made = {
				id: input.id,
				type: input.type,
				thread: input.thread,
				botId: input.botId,
				addressees: [...input.addressees],
				fields,
				status: "waiting",
				createdAt: new Date().toISOString(),
				unannounced: true,
			};
			cards.push(made);
			return made;
		});
		// A rerun that finds its Card already made announces nothing.
		if (made !== undefined) this.#notify(made);
		return card;
	}

	async get(id: string): Promise<Card | undefined> {
		await this.#writes;
		return (await this.#load()).find((c) => c.id === id);
	}

	/** The Cards of one thread that this Member may see, oldest first, settled ones included. */
	async inThread(thread: string, memberId: string): Promise<Card[]> {
		await this.#writes;
		return (await this.#load()).filter((c) => c.thread === String(thread) && c.addressees.includes(memberId));
	}

	/** The Cards waiting for this Member to answer, in every thread: what the app's badges count. */
	async waitingFor(memberId: string): Promise<Card[]> {
		await this.#writes;
		return (await this.#load()).filter((c) => c.status === "waiting" && c.addressees.includes(memberId));
	}

	/** Waiting Cards whose push has not gone out yet. */
	async unannounced(): Promise<Card[]> {
		await this.#writes;
		return (await this.#load()).filter((c) => c.status === "waiting" && c.unannounced === true);
	}

	/** Records that the Card's push has gone out. Nothing a Member sees changes, so watchers are not told. */
	async markAnnounced(id: string): Promise<void> {
		await this.#change((cards) => {
			const i = cards.findIndex((c) => c.id === id);
			if (i === -1 || cards[i]!.unannounced !== true) return;
			const { unannounced: _, ...rest } = cards[i]!;
			cards[i] = rest;
		});
	}

	/** Answered Cards whose answer the Bot does not have yet, in the order they were answered. */
	async undelivered(): Promise<Card[]> {
		await this.#writes;
		return (await this.#load()).filter((c) => c.undelivered === true).sort((a, b) => (a.resolvedAt ?? "").localeCompare(b.resolvedAt ?? ""));
	}

	/** Records that the Bot has the answer. */
	async markDelivered(id: string): Promise<void> {
		const delivered = await this.#change((cards) => {
			const i = cards.findIndex((c) => c.id === id);
			if (i === -1 || cards[i]!.undelivered !== true) return undefined;
			const { undelivered: _, ...rest } = cards[i]!;
			return (cards[i] = rest);
		});
		if (delivered !== undefined) this.#notify(delivered);
	}

	/**
	 * Settles a waiting Card for `by`, with its answer marked as not yet delivered, in the same write. Returns the settled Card, or undefined if it was no longer waiting (someone else got
	 * there first), so two answers cannot both win.
	 */
	async settle(id: string, status: Exclude<CardStatus, "waiting">, by: string, extra: { choice?: number; answer?: string } = {}): Promise<Card | undefined> {
		const settled = await this.#change((cards) => {
			const i = cards.findIndex((c) => c.id === id);
			if (i === -1 || cards[i]!.status !== "waiting") return undefined;
			const { unannounced: _, ...open } = cards[i]!;
			return (cards[i] = { ...open, status, resolvedBy: by, resolvedAt: new Date().toISOString(), undelivered: true, ...extra });
		});
		if (settled !== undefined) this.#notify(settled);
		return settled;
	}

	/** Calls `listener` after any Card is made or settled. Returns an unsubscribe function. */
	subscribe(listener: (card: Card) => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	#notify(card: Card) {
		for (const listener of this.#listeners) listener(card);
	}
}
