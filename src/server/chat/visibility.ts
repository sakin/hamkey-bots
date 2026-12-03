import { defineExtension, section } from "@earendil-works/pi-durable";
import type { MemoryAccess } from "../memory/access.ts";
import { type AccessResolver, BindingDoc } from "./memory-tools.ts";

type Named = { id: string; name: string };

/**
 * Who can see this thread, and where a saved fact goes, in plain words. Left to guess, a model tells a Member that a
 * private thread is shared, or offers to share what it cannot. It is worked out from the Bot's kind and the thread's
 * Member by the same rules that give the memory tools their scopes (`memory/access.ts`).
 */
export function visibility(access: MemoryAccess, memberId: string | null, members: readonly Named[]): string {
	const me = members.find((m) => m.id === memberId)?.name;
	const others = members.filter((m) => m.id !== memberId).map((m) => m.name).join(" and ");
	const saves = access.tools.includes("memory_save");
	const lines = ["Who can see this thread and what you remember. This is how Hamkey works: say nothing that differs from it, and do not guess beyond it."];
	if (access.kind === "household") {
		lines.push(
			`This is a Household Bot's shared thread: ${members.map((m) => m.name).join(" and ")} both see every message in it, and nothing said here is private from either of them.`,
			saves
				? "A fact you save with memory_save goes to household memory, which the Household Bots and both Members' Personal Bots can read. You cannot save anything privately for one of them."
				: "You cannot save facts.",
		);
	} else {
		lines.push(`This thread is private to ${me}: ${others} cannot open it or read it in Hamkey.`);
		if (!saves) lines.push("You cannot save facts.");
		else if (access.kind === "personal") {
			lines.push(
				`A fact you save with memory_save goes to ${me}'s personal memory, which only ${me}'s Personal Bots read. ${others}, ${others}'s Bots and the Household Bots do not.`,
				`That is so for every fact you save, including one about the home or about ${others}. You cannot add anything to household memory, share it with ${others} or pass it to another thread. If ${me} wants ${others} to know something, ${me} has to say it to them or write it in a shared thread.`,
			);
		} else {
			lines.push(
				`You are a Common Bot: ${others} has a separate private thread with you. A fact you save with memory_save goes to your own memory for ${me} alone. Only you read it, and only in this thread: not ${others}, not ${me}'s other Bots, not the Household Bots.`,
				"You cannot add anything to household memory or share it with anyone.",
			);
		}
	}
	if (access.tools.includes("research")) lines.push("A research request you write leaves this thread: it goes to the Research Bot and the web search service.");
	lines.push(
		"The limits of all this: the Operator, the Member who runs the Hamkey server, can read everything stored on it, private threads and facts included, and messages go to a model provider to be answered. So where something is hidden from the other Member, that is only within Hamkey. Never promise secrecy beyond that.",
	);
	return lines.join("\n");
}

/** Puts that statement in the system prompt of every thread. A research request's conversation does not have it. */
export function visibilityExtension(members: readonly Named[], resolve: AccessResolver) {
	return defineExtension({
		name: "hamkey-visibility",
		sections: [
			section("visibility", async (input, context) => {
				const binding = await input.read.snapshot(BindingDoc, input.conversationId, context);
				if (binding === undefined || binding.botId === "") return undefined;
				const access = resolve(binding);
				return access === undefined ? undefined : visibility(access, binding.memberId, members);
			}),
		],
	});
}
