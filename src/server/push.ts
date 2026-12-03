import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Card, CardStore } from "./card-store.ts";

/** A browser's Web Push subscription, as `PushManager.subscribe()` returns it as JSON. */
export type PushSubscription = { endpoint: string; keys: { p256dh: string; auth: string } };

/**
 * What a push carries. It is the same for every push on purpose: it names no Bot and quotes nothing, because push
 * services outside the household carry it (the payload is encrypted, but the service still sees that a push happened).
 */
export type PushPayload = { title: string; body: string; url: string };
export const GENERIC_PUSH: PushPayload = { title: "Hamkey", body: "A Bot needs you", url: "/" };

/** "gone" means the push service says the subscription no longer exists, so it should be dropped. */
export type PushResult = "ok" | "gone" | "failed";
export interface PushSender {
	send(subscription: PushSubscription, payload: PushPayload): Promise<PushResult>;
}

export class InvalidSubscription extends Error {}

/** Most devices one Member may register, so the file and the fan-out stay small. */
export const MAX_SUBSCRIPTIONS = 10;
const MAX_ENDPOINT = 1024;

const BASE64URL = /^[A-Za-z0-9_-]+$/;
const decoded = (value: string) => Buffer.from(value, "base64url").length;

/**
 * Checks a subscription a client sent and returns only the fields Hamkey uses. The server will POST to the endpoint, so
 * it must be an https address with a name, not a bare IP or localhost that would point the server at its own network.
 */
export function validateSubscription(input: unknown): PushSubscription {
	const body = (input ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
	const { endpoint } = body;
	if (typeof endpoint !== "string" || endpoint.length > MAX_ENDPOINT) throw new InvalidSubscription("The endpoint must be a web address of at most 1024 characters.");
	let url: URL;
	try {
		url = new URL(endpoint);
	} catch {
		throw new InvalidSubscription("The endpoint is not a web address.");
	}
	const host = url.hostname;
	if (url.protocol !== "https:" || url.username !== "" || url.password !== "") throw new InvalidSubscription("The endpoint must be an https address.");
	if (!host.includes(".") || host.startsWith("[") || /^[\d.]+$/.test(host) || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
		throw new InvalidSubscription("The endpoint must be a public host name.");
	}
	const { p256dh, auth } = body.keys ?? {};
	// p256dh is an uncompressed P-256 point (65 bytes); auth is a 16-byte secret (RFC 8291).
	if (typeof p256dh !== "string" || !BASE64URL.test(p256dh) || decoded(p256dh) !== 65) throw new InvalidSubscription("keys.p256dh is not a valid key.");
	if (typeof auth !== "string" || !BASE64URL.test(auth) || decoded(auth) !== 16) throw new InvalidSubscription("keys.auth is not a valid secret.");
	return { endpoint, keys: { p256dh, auth } };
}

/**
 * Push subscriptions per Member, kept in `<dataDir>/push.json` (mode 600: an endpoint is a capability to push to a
 * device), and the one rule for when a push is sent: when a Choice Card starts waiting, to the Members it is addressed
 * to. Nothing else sends a push (ADR 0014).
 */
export class Push {
	readonly #file: string;
	readonly #sender: PushSender;
	#loading: Promise<Record<string, PushSubscription[]>> | undefined;
	#writes: Promise<unknown> = Promise.resolve();
	readonly #pending = new Set<Promise<unknown>>();
	readonly #announcing = new Map<string, Promise<void>>();
	/** The VAPID public key the browser subscribes with. */
	readonly publicKey: string;

	constructor(options: { dataDir: string; sender: PushSender; publicKey: string }) {
		this.#file = join(options.dataDir, "push.json");
		this.#sender = options.sender;
		this.publicKey = options.publicKey;
	}

	#load() {
		this.#loading ??= readFile(this.#file, "utf8").then(
			(raw) => JSON.parse(raw) as Record<string, PushSubscription[]>,
			(error) => {
				if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
				throw error;
			},
		);
		this.#loading.catch(() => (this.#loading = undefined));
		return this.#loading;
	}

	#change<T>(change: (all: Record<string, PushSubscription[]>) => T): Promise<T> {
		const run = this.#writes.then(async () => {
			const next = structuredClone(await this.#load());
			const result = change(next);
			await mkdir(join(this.#file, ".."), { recursive: true });
			await writeFile(`${this.#file}.tmp`, JSON.stringify(next, null, 2), { mode: 0o600 });
			await rename(`${this.#file}.tmp`, this.#file);
			this.#loading = Promise.resolve(next);
			return result;
		});
		this.#writes = run.catch(() => {});
		return run;
	}

	/**
	 * Registers a device for a Member. A device (endpoint) belongs to one Member at a time: registering it again moves it,
	 * so a phone handed to the other Member never keeps pushing to the first.
	 */
	async subscribe(memberId: string, subscription: PushSubscription): Promise<void> {
		await this.#change((all) => {
			for (const [id, list] of Object.entries(all)) all[id] = list.filter((s) => s.endpoint !== subscription.endpoint);
			const mine = (all[memberId] ??= []);
			mine.push(subscription);
			// The oldest registrations go first once the limit is reached.
			while (mine.length > MAX_SUBSCRIPTIONS) mine.shift();
		});
	}

	/** Removes this Member's device. Another Member's registration of the same endpoint is not touched. */
	async unsubscribe(memberId: string, endpoint: string): Promise<void> {
		await this.#change((all) => {
			all[memberId] = (all[memberId] ?? []).filter((s) => s.endpoint !== endpoint);
		});
	}

	async subscriptionsFor(memberId: string): Promise<PushSubscription[]> {
		await this.#writes;
		return (await this.#load())[memberId] ?? [];
	}

	/**
	 * Announces each Choice Card that starts waiting, and, on a start, any the last process stored but did not announce.
	 * Only the Card store reaches here, so tools never know push exists, and replies and answers send nothing. Returns a
	 * function that stops watching.
	 */
	watch(cards: CardStore): () => void {
		const stop = cards.subscribe((card) => this.#track(this.#announce(cards, card)));
		this.#track(cards.unannounced().then((left) => Promise.all(left.map((card) => this.#announce(cards, card)))));
		return stop;
	}

	/**
	 * Sends the push for a Card that still needs one. The Card keeps its mark until every device has been tried, so a
	 * killed process leaves it for the next one. A service that refuses or cannot be reached is not tried again: the
	 * badge in the app still shows the Card.
	 */
	#announce(cards: CardStore, card: Card): Promise<void> {
		if (card.type !== "choice" || card.status !== "waiting" || card.unannounced !== true) return Promise.resolve();
		let running = this.#announcing.get(card.id);
		if (running === undefined) {
			running = Promise.all(card.addressees.map((member) => this.#notify(member)))
				.then(() => cards.markAnnounced(card.id))
				.finally(() => this.#announcing.delete(card.id));
			this.#announcing.set(card.id, running);
		}
		return running;
	}

	async #notify(memberId: string) {
		await Promise.all(
			(await this.subscriptionsFor(memberId)).map(async (subscription) => {
				const result = await this.#sender.send(subscription, GENERIC_PUSH).catch((): PushResult => "failed");
				if (result === "gone") await this.unsubscribe(memberId, subscription.endpoint);
			}),
		);
	}

	#track(work: Promise<unknown>) {
		const tracked = work
			.catch((error) => console.error("A push could not be sent.", error))
			.then(() => void this.#pending.delete(tracked));
		this.#pending.add(tracked);
	}

	/** Resolves when every push started so far has been handed to the sender. For tests and shutdown. */
	async idle(): Promise<void> {
		while (this.#pending.size > 0) await Promise.all(this.#pending);
	}
}
