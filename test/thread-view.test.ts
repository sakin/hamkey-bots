import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { afterEach, describe, expect, it } from "vitest";
import { Crashes, eventually } from "./crash.ts";
import { ann, type Hamkey, startHamkey } from "./harness.ts";
import { say } from "./say.ts";

/** What of a thread's transcript a Member is shown. */
const crashes = new Crashes();
let hamkey: Hamkey | undefined;
afterEach(async () => {
	await hamkey?.stop();
	hamkey = undefined;
	await crashes.cleanup();
});

const shown = (view: { messages: { role: string; text: string }[] }) => view.messages.map((m) => `${m.role}:${m.text}`);

describe("the thread view", () => {
	it("draws no bubble for the blank text a model sends along with a tool call", async () => {
		hamkey = await startHamkey();
		const blankThenTool = fauxAssistantMessage([fauxText("\n\n "), fauxToolCall("memory_search", { query: "tea" })], { stopReason: "toolUse" });
		const { view } = await say(hamkey, hamkey.ann, "What tea do I like?", [blankThenTool, fauxAssistantMessage([fauxText("Mint.")])]);
		expect(shown(view)).toEqual(["user:What tea do I like?", "assistant:Mint."]);
	});

	it("drops what a failed attempt had written once the request is retried", async () => {
		hamkey = await startHamkey();
		const failed = fauxAssistantMessage([fauxText("Half a rep")], { stopReason: "error", errorMessage: "Provider overloaded: 529" });
		hamkey.faux.setResponses([failed, fauxAssistantMessage([fauxText("The whole reply.")])]);
		await hamkey.ann.send("Tell me");
		const view = await eventually(async () => {
			const v = await (await hamkey!.ann.get("/api/bots/primary-ann")).json();
			return !v.busy && v.messages.some((m: { text: string }) => m.text === "The whole reply.") ? v : undefined;
		}, "the retried reply");
		expect(shown(view)).toEqual(["user:Tell me", "assistant:The whole reply."]);
	});

	it("keeps no cut-off reply after the server is killed while the reply is streaming", async () => {
		const folders = await crashes.folders();
		// Long enough that the kill lands while it is still being written (the scripted model writes 400 tokens a second).
		const long = `START ${"and more words ".repeat(600)}END`;
		const first = await crashes.start(folders, [{ text: long }]);
		await first.send(ann, "primary-ann", "Write a lot");
		const partial = await eventually(async () => (await first.view(ann, "primary-ann")).draft || undefined, "part of the reply");
		expect(partial.startsWith("START")).toBe(true);
		expect(partial.endsWith("END")).toBe(false);
		await first.kill();

		const second = await crashes.start(folders, [{ text: "The whole reply." }]);
		const view = await second.answered(ann, "primary-ann");
		expect(shown(view)).toEqual(["user:Write a lot", "assistant:The whole reply."]);
		expect(view.draft).toBeUndefined();
	});
});
