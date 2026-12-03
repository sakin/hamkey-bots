import { createHash } from "node:crypto";
import { Type } from "@earendil-works/pi-ai";
import { defineExtension, defineTool } from "@earendil-works/pi-durable";
import type { CardStore } from "../card-store.ts";
import { InvalidCard, LIMITS } from "../cards.ts";
import { type AccessResolver, BindingDoc } from "./memory-tools.ts";

const text = (value: string) => ({ output: [{ type: "text" as const, text: value }] });

/**
 * The tool that puts a Choice Card in front of a Member: `ask_choice`. It only creates a waiting Card and returns at
 * once. The answer arrives later, as an HTTP action the server checks, outside any tool call (ADR 0008), so no tool
 * here can answer a Card. Which conversation a Card belongs to comes from the conversation's binding, never from the
 * arguments; who may answer it comes from the binding too, plus an optional single Member in a shared thread.
 */
export function cardsExtension(cards: CardStore, members: readonly { id: string; name: string }[], resolve: AccessResolver) {
	/** Same call, same Card, so a rerun after a crash does not post a second one. */
	const cardId = (taskId: string) => `card-${createHash("sha256").update(taskId).digest("hex").slice(0, 24)}`;

	/** The Member a name or id refers to, matched without regard to case. */
	const memberNamed = (value: string) => {
		const wanted = value.trim().toLowerCase();
		return members.find((m) => m.id.toLowerCase() === wanted || m.name.toLowerCase() === wanted);
	};

	const choose = defineTool({
		name: "ask_choice",
		description:
			`Ask the Member to pick one of 2 to 6 short options by tapping a card in the thread. They may also write their own answer on the card. Plain text only, no formatting. Their answer arrives as the next message, so stop after asking and wait for it. In a shared thread you may name one Member in "member" so that only they can answer; leave it out and either Member can answer.`,
		parameters: Type.Object({
			question: Type.String({ description: `The question, at most ${LIMITS.question} characters.` }),
			options: Type.Array(Type.String(), { description: `2 to ${LIMITS.maxOptions} options, each at most ${LIMITS.option} characters.` }),
			member: Type.Optional(Type.String({ description: "Shared thread only: the name of the one Member who may answer this card." })),
		}),
		replay: "safe",
		async execute(args, api, context) {
			const binding = await api.snapshot(BindingDoc, api.conversationId, context);
			const access = binding === undefined || binding.botId === "" ? undefined : resolve(binding);
			if (binding === undefined || access === undefined || !access.tools.includes("ask_choice")) throw new Error("This tool is not available.");
			// Everything but `member` is the Card's fields, and the catalog refuses any field it does not list.
			const { member, ...fields } = args;
			let addressees: string[];
			if (binding.memberId !== null) {
				// A personal thread is answered only by its own Member, so naming anyone else is an error, not a quiet change.
				if (member !== undefined && memberNamed(member)?.id !== binding.memberId) {
					throw new Error("This conversation is with one Member, so the card can only be for them. Leave out member.");
				}
				addressees = [binding.memberId];
			} else if (member === undefined) {
				addressees = members.map((m) => m.id);
			} else {
				const chosen = memberNamed(member);
				if (chosen === undefined) throw new Error(`No Member called "${member.slice(0, 40)}". Use one of: ${members.map((m) => m.name).join(", ")}.`);
				addressees = [chosen.id];
			}
			try {
				await cards.create({
					id: cardId(String(api.taskId)),
					type: "choice",
					thread: String(api.conversationId),
					botId: binding.botId,
					addressees,
					fields,
				});
			} catch (error) {
				if (error instanceof InvalidCard) throw new Error(error.message);
				throw error;
			}
			return text("The card is posted in the thread. Their answer will arrive as the next message. Do not guess an answer; stop and wait for it.");
		},
	});

	return defineExtension({ name: "hamkey-cards", tools: [choose] });
}
