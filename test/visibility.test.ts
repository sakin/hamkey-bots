import { afterEach, describe, expect, it } from "vitest";
import { type Hamkey, startHamkey } from "./harness.ts";
import { converse, reply } from "./scenario.ts";

/**
 * What each Bot is told about who can see its thread and where a saved Fact goes. The model is scripted, so this proves
 * what reaches the model, not what a real model then says.
 */
let hamkey: Hamkey | undefined;
afterEach(async () => {
	await hamkey?.stop();
	hamkey = undefined;
});

const COACH = { id: "coach", name: "Coach", kind: "common", instructions: "Coach." };
const QUIET = { id: "quiet", name: "Quiet", kind: "personal", owner: "ann", instructions: "Quiet.", tools: [] };

/** The system prompt and tools as the model receives them. */
async function shownTo(bot: string, who: "ann" | "ben" = "ann") {
	hamkey ??= await startHamkey({ extraBots: [COACH, QUIET] });
	const { seen } = await converse(hamkey, bot, hamkey[who], "Who can see this?", [reply("Let me say.")]);
	return seen[0]!.messages;
}

describe("a Bot is told truthfully who can see its thread and where a Fact goes", () => {
	it("a Primary Bot: the thread and saved facts are its Member's alone", async () => {
		const prompt = await shownTo("primary-ann");
		expect(prompt).toContain("This thread is private to Ann: Ben cannot open it or read it in Hamkey.");
		expect(prompt).toContain("goes to Ann's personal memory, which only Ann's Personal Bots read.");
		expect(prompt).toContain("You cannot add anything to household memory, share it with Ben");
		expect(prompt).toContain("the Operator, the Member who runs the Hamkey server, can read everything stored on it");
		expect(prompt).not.toContain("both see every message");
	});

	it("each Member's Primary Bot names the right Member", async () => {
		expect(await shownTo("primary-ben", "ben")).toContain("This thread is private to Ben: Ann cannot open it");
	});

	it("a Household Bot: both see the thread and facts go to household memory", async () => {
		const prompt = await shownTo("meal-planner");
		expect(prompt).toContain("Ann and Ben both see every message in it");
		expect(prompt).toContain("goes to household memory, which the Household Bots and both Members' Personal Bots can read.");
		expect(prompt).toContain("A research request you write leaves this thread");
		expect(prompt).not.toContain("This thread is private to");
	});

	it("a Common Bot: a private thread, and memory of its own for that Member", async () => {
		const prompt = await shownTo("coach");
		expect(prompt).toContain("This thread is private to Ann");
		expect(prompt).toContain("goes to your own memory for Ann alone.");
		expect(prompt).not.toContain("Ann's personal memory, which");
	});

	it("a Bot without memory_save, and the Research Bot, are told they save nothing", async () => {
		for (const bot of ["quiet", "research"]) {
			const prompt = await shownTo(bot);
			expect(prompt).toContain("This thread is private to Ann");
			expect(prompt).toContain("You cannot save facts.");
		}
	});

	it("memory_save says where a fact goes for each kind of Bot", async () => {
		const prompt = await shownTo("primary-ann");
		for (const phrase of ["a Personal Bot saves to its own Member's personal memory", "a Household Bot saves to household memory", "a Common Bot saves to its own memory"]) expect(prompt).toContain(phrase);
	});
});
