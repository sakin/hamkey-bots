import type { Bots } from "./bots.ts";
import type { Card, CardStore } from "./card-store.ts";
import type { ChatEngine } from "./chat/engine.ts";
import type { Member } from "./members.ts";
import { specFor, type Threads } from "./threads.ts";

export type CardDeliveryOptions = {
	members: readonly Member[];
	engine: ChatEngine;
	bots: Bots;
	threads: Threads;
	cards: CardStore;
};

const FIRST_RETRY_MS = 500;
const LAST_RETRY_MS = 60_000;

/** What the thread shows for an answer, and what the Bot reads. Built from the Card alone, so every attempt says the same. */
function answerOf(card: Card, member: Member) {
	if (card.status === "chosen") {
		const picked = card.fields.options[card.choice!]!;
		return { action: "choose", summary: `Chose: ${picked}`, content: `${member.name} chose: ${picked} (answering "${card.fields.question}")` };
	}
	return { action: "answer", summary: `Answered: ${card.answer}`, content: `${member.name} answered "${card.answer}" (to "${card.fields.question}")` };
}

/**
 * Gets a Card's answer to its Bot, once. The answer is written to the Card first, marked undelivered, so neither a
 * failure nor a killed process can lose it. It stays marked until the engine has taken it, and is tried again until
 * then: by this process after a failure, and by the next one after a crash. Every attempt uses the same request id, so
 * Pi Durable returns the submission it already has, and an attempt that did arrive is not heard twice (ADR 0013).
 */
export class CardDelivery {
	readonly #options: CardDeliveryOptions;
	readonly #running = new Map<string, Promise<boolean>>();
	#timer: NodeJS.Timeout | undefined;
	#delay = FIRST_RETRY_MS;
	#stopped = false;

	constructor(options: CardDeliveryOptions) {
		this.#options = options;
	}

	/** Delivers one answered Card now. False means it could not be, and will be tried again. Never throws. */
	deliver(card: Card): Promise<boolean> {
		let running = this.#running.get(card.id);
		if (running === undefined) {
			running = this.#attempt(card)
				.catch((error) => {
					console.error(`The answer on Card ${card.id} could not be delivered; it will be tried again.`, error);
					return false;
				})
				.then((delivered) => {
					this.#running.delete(card.id);
					if (!delivered) this.#later();
					return delivered;
				});
			this.#running.set(card.id, running);
		}
		return running;
	}

	/** Delivers every answer still waiting, oldest first: what a start does with what the last process left. */
	async recover(): Promise<void> {
		try {
			let failed = false;
			for (const card of await this.#options.cards.undelivered()) {
				if (this.#stopped) return;
				failed = !(await this.deliver(card)) || failed;
			}
			if (!failed) this.#delay = FIRST_RETRY_MS;
		} catch (error) {
			console.error("Answers waiting for delivery could not be read.", error);
			this.#later();
		}
	}

	stop() {
		this.#stopped = true;
		clearTimeout(this.#timer);
	}

	#later() {
		if (this.#stopped || this.#timer !== undefined) return;
		this.#timer = setTimeout(() => {
			this.#timer = undefined;
			void this.recover();
		}, this.#delay);
		// A waiting retry must not keep a closing process alive.
		this.#timer.unref();
		this.#delay = Math.min(this.#delay * 2, LAST_RETRY_MS);
	}

	async #attempt(card: Card): Promise<boolean> {
		const { members, engine, bots, threads, cards } = this.#options;
		const member = members.find((m) => m.id === card.resolvedBy);
		await bots.reload();
		// The thread is looked up again, so an answer only ever reaches a thread its Member may still use.
		const found = member === undefined ? undefined : await threads.mainThread(member, card.botId);
		if (member === undefined || found === undefined || String(found.thread) !== card.thread) return false;
		const answer = answerOf(card, member);
		await engine.configure(found.thread, specFor(found.bot, found.memberId));
		await engine.sendCardAction(found.thread, answer.content, `card:${card.id}`, {
			card: card.id,
			action: answer.action,
			by: member.id,
			summary: answer.summary,
		});
		await cards.markDelivered(card.id);
		return true;
	}
}
