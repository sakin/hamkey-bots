import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Crashes, eventually, release, runs, sleep, type Step, type View } from "./crash.ts";
import { ann, ben, type Hamkey, startHamkey } from "./harness.ts";

/**
 * What a Member sees when the server is killed (SIGKILL, no close) and started again on the same data folder. The kills
 * are real: Hamkey runs as a child process (see `fixtures/faux-server.ts`). A restarted server is either another child
 * or, when a test needs to look inside the engine, a normal in-process `startHamkey` on the same folder.
 */
const crashes = new Crashes();
let hamkey: Hamkey | undefined;
afterEach(async () => {
	await hamkey?.stop();
	hamkey = undefined;
	await crashes.cleanup();
});

const BOT = "primary-ann";
const SCOUT = { id: "scout", name: "Scout", kind: "household", instructions: "Scout.", tools: ["research"] };
const reply = (text: string) => fauxAssistantMessage([fauxText(text)]);

/** Waits until the Bot has finished and its last message is an answer. */
const finished = (h: Hamkey, bot = BOT) =>
	eventually(async () => {
		const v: View = await (await h.ann.get(`/api/bots/${bot}`)).json();
		return !v.busy && v.messages.at(-1)?.role === "assistant" ? v : undefined;
	}, "the Bot to finish");

const toolStarted = (check: () => Promise<boolean>) => eventually(async () => ((await check()) ? true : undefined), "the tool to start");

describe("restart recovery", () => {
	it("finishes a conversation whose server was killed mid-run, with the message submitted once", async () => {
		const folders = await crashes.folders();
		const first = await crashes.start(folders, [{ text: "Hello Ann", reached: "answer", hold: true }]);
		expect((await first.send(ann, BOT, "Hi there", "tap-1")).status).toBe(202);
		await first.reached("answer");
		expect((await first.view(ann, BOT)).busy).toBe(true);
		await first.kill();

		// A new process on the same data folder picks the work up on its own: no request is needed to wake it.
		const second = await crashes.start(folders, [{ text: "Hello Ann" }]);
		const view = await second.answered(ann, BOT);
		expect(view.messages.map((m) => `${m.role}:${m.text}`)).toEqual(["user:Hi there", "assistant:Hello Ann"]);
		expect(view.error).toBeUndefined();

		// The phone never heard the 202, so it sends the same message again with the same request id: not a second message.
		expect((await second.send(ann, BOT, "Hi there", "tap-1")).status).toBe(202);
		await new Promise((r) => setTimeout(r, 300));
		const after = await second.answered(ann, BOT);
		expect(after.messages.map((m) => `${m.role}:${m.text}`)).toEqual(["user:Hi there", "assistant:Hello Ann"]);
		// The model was asked for the one answer in each process and not again for the resend.
		expect(await crashes.prompts(folders.control)).toHaveLength(2);
	});

	it("does not run a tool that is not replay-safe again, and tells the model it was interrupted", async () => {
		const folders = await crashes.folders();
		const first = await crashes.start(folders, [{ call: ["effect_unsafe", {}] }]);
		await first.send(ann, BOT, "Do the thing");
		await toolStarted(async () => (await runs(folders.control, "effect_unsafe")) === 1);
		await first.kill();
		// The tool would finish now if it were run again.
		await release(folders.control);

		const second = await crashes.start(folders, [{ text: "It was interrupted." }]);
		const view = await second.answered(ann, BOT);
		expect(view.messages.at(-1)!.text).toBe("It was interrupted.");
		expect(await runs(folders.control, "effect_unsafe")).toBe(1);
		// The model's next request carries the interrupted result, not a success.
		const prompts = await crashes.prompts(folders.control);
		const next = prompts.at(-1)!;
		expect(next).toMatch(/effect_unsafe was interrupted and may have partially run/);
		expect(next).not.toContain("effect_unsafe finished");
	});

	it("runs a replay-safe tool again after a kill", async () => {
		const folders = await crashes.folders();
		const first = await crashes.start(folders, [{ call: ["effect_safe", {}] }]);
		await first.send(ann, BOT, "Do the safe thing");
		await toolStarted(async () => (await runs(folders.control, "effect_safe")) === 1);
		await first.kill();
		await release(folders.control);

		const second = await crashes.start(folders, [{ text: "Safe and done." }]);
		const view = await second.answered(ann, BOT);
		expect(view.messages.at(-1)!.text).toBe("Safe and done.");
		expect(await runs(folders.control, "effect_safe")).toBe(2);
		expect((await crashes.prompts(folders.control)).at(-1)).toContain("effect_safe finished");
	});

	it("sends a message once when the same request id arrives twice in one process", async () => {
		hamkey = await startHamkey();
		hamkey.faux.setResponses([reply("Hello"), reply("Spare")]);
		expect((await hamkey.ann.send("Hi", "dup-1")).status).toBe(202);
		expect((await hamkey.ann.send("Hi", "dup-1")).status).toBe(202);
		const view = await finished(hamkey);
		expect(view.messages.filter((m) => m.role === "user")).toHaveLength(1);
		expect(hamkey.faux.state.callCount).toBe(1);
		// The id is the Member's own: Ben sending the same id to his Bot is his own message, not a repeat of Ann's.
		hamkey.faux.setResponses([reply("Hello Ben")]);
		await hamkey.ben.send("Hi", "dup-1");
		const bens: View = await eventually(async () => {
			const v: View = await (await hamkey!.ben.get("/api/bots/primary-ben")).json();
			return !v.busy && v.messages.at(-1)?.role === "assistant" ? v : undefined;
		}, "Ben's answer");
		expect(bens.messages.filter((m) => m.role === "user")).toHaveLength(1);
	});

	it("sends a message once when the same request id arrives again after a restart", async () => {
		hamkey = await startHamkey();
		hamkey.faux.setResponses([reply("Hello")]);
		await hamkey.ann.send("Hi", "dup-2");
		await finished(hamkey);
		const dataDir = hamkey.dataDir;
		await hamkey.stop({ keepData: true });

		hamkey = await startHamkey({ dataDir });
		hamkey.faux.setResponses([reply("Never asked")]);
		expect((await hamkey.ann.send("Hi", "dup-2")).status).toBe(202);
		await sleep(300);
		const view: View = await (await hamkey.ann.get(`/api/bots/${BOT}`)).json();
		expect(view.messages.map((m) => `${m.role}:${m.text}`)).toEqual(["user:Hi", "assistant:Hello"]);
		expect(hamkey.faux.state.callCount).toBe(0);
	});
});

describe("restart recovery of research calls", () => {
	it("resumes an interrupted research call in the same child conversation", async () => {
		const folders = await crashes.folders();
		const first = await crashes.start(
			folders,
			[
				{ call: ["research", { request: "gifts" }] },
				{ call: ["web_search", { query: "gifts" }] },
				{ text: "A tea set.", reached: "child", hold: true },
			],
			{ extraBots: [SCOUT] },
		);
		await first.send(ann, "scout", "Find a gift");
		await first.reached("child");
		await first.kill();

		hamkey = await startHamkey({ dataDir: folders.dataDir, extraBots: [SCOUT] });
		hamkey.faux.setResponses([reply("A tea set."), reply("Try a tea set.")]);
		const view = await finished(hamkey, "scout");
		expect(view.messages.map((m) => `${m.role}:${m.text}`)).toEqual(["user:Find a gift", "assistant:Try a tea set."]);
		// One thread and one research child: the rerun found the child again instead of making another.
		expect(await hamkey.engine.conversationCount()).toBe(2);
		// The child's one request was answered once, then the Bot's own: two model requests after the restart.
		expect(hamkey.faux.state.callCount).toBe(2);
	});
});

describe("a task parked after repeated crashes", () => {
	it("shows the thread as stuck and finishes after a retry", async () => {
		const folders = await crashes.folders();
		// The replay-safe test tool holds forever, so each restart finds it cut off again.
		let server = await crashes.start(folders, [{ call: ["effect_safe", {}] }], { restartLimit: 2 });
		await server.send(ann, BOT, "Start the long job");
		await toolStarted(async () => (await runs(folders.control, "effect_safe")) === 1);

		// Kill it again and again. Each new process either runs the tool once more (and is cut off) or finds it parked.
		let stuck: View | undefined;
		let kills = 0;
		while (stuck === undefined && kills < 5) {
			await server.kill();
			kills++;
			server = await crashes.start(folders, [{ text: "The job is done." }], { restartLimit: 2 });
			stuck = await eventually(async () => {
				const v = await server.view(ann, BOT);
				if (v.stuck) return v;
				return (await runs(folders.control, "effect_safe")) > kills ? "ran" : undefined;
			}, "the thread to be stuck or to run again").then((found) => (found === "ran" ? undefined : found));
		}
		expect(stuck?.stuck).toBe(true);
		expect(kills).toBe(2);
		// Parked work is not run: the tool ran in the first process and the second, and not in the third.
		expect(await runs(folders.control, "effect_safe")).toBe(2);
		// The view still has the Member's message, and nothing was answered.
		expect(stuck!.messages.map((m) => `${m.role}:${m.text}`)).toEqual(["user:Start the long job"]);

		// Only the Member whose thread it is can retry it, and a thread with nothing parked says so.
		expect((await server.request(ben, `/api/bots/${BOT}/retry`, { method: "POST" })).status).toBe(404);
		expect((await server.request(ben, "/api/bots/primary-ben/retry", { method: "POST" })).status).toBe(409);

		await release(folders.control);
		expect((await server.request(ann, `/api/bots/${BOT}/retry`, { method: "POST" })).status).toBe(202);
		const done = await server.answered(ann, BOT);
		expect(done.messages.at(-1)!.text).toBe("The job is done.");
		expect(done.stuck).toBeUndefined();
		expect(await runs(folders.control, "effect_safe")).toBe(3);
	});

	it("shows the caller's thread as stuck when the parked work is inside its research", async () => {
		const folders = await crashes.folders();
		const search: Step = { text: "A tea set.", reached: "child", hold: true };
		let server = await crashes.start(folders, [{ call: ["research", { request: "gifts" }] }, search], { extraBots: [SCOUT], restartLimit: 2 });
		await server.send(ann, "scout", "Find a gift");
		await server.reached("child");

		// Each new process asks the model again for the research answer, which holds, until the task is parked.
		let kills = 0;
		let stuck = false;
		while (!stuck && kills < 5) {
			await server.kill();
			kills++;
			const asked = (await crashes.prompts(folders.control)).length;
			server = await crashes.start(folders, [search], { extraBots: [SCOUT], restartLimit: 2 });
			stuck = await eventually(async () => {
				if ((await server.view(ann, "scout")).stuck) return "stuck";
				return (await crashes.prompts(folders.control)).length > asked ? "ran" : undefined;
			}, "the thread to be stuck or to run again").then((found) => found === "stuck");
		}
		expect(stuck).toBe(true);
		// Nobody else's thread is marked.
		expect((await server.view(ann, BOT)).stuck).toBeUndefined();

		await release(folders.control);
		expect((await server.request(ben, "/api/bots/scout/retry", { method: "POST" })).status).toBe(202);
		const done = await server.answered(ann, "scout");
		expect(done.stuck).toBeUndefined();
		expect(done.messages.at(-1)!.role).toBe("assistant");
	});
});

describe("a Choice Card across a restart (ADR 0008, ADR 0013)", () => {
	const PASTA = { question: "Pasta or rice?", options: ["Pasta", "Rice"] };
	const asksPasta: Step[] = [{ call: ["ask_choice", PASTA] }, { text: "Pick one above." }];
	const tap = (request: (path: string, init: RequestInit) => Promise<Response>, card: string, option = 0) =>
		request(`/api/cards/${card}/actions`, { method: "POST", body: JSON.stringify({ action: "choose", option }) });

	/** A server with one Card waiting in Ann's thread. */
	async function withWaitingCard(more: Parameters<Crashes["start"]>[2] = {}) {
		const folders = await crashes.folders();
		const server = await crashes.start(folders, asksPasta, more);
		await server.send(ann, BOT, "What for dinner?");
		const card = (await server.answered(ann, BOT)).cards[0]!;
		expect(card).toMatchObject({ type: "choice", status: "waiting" });
		return { folders, server, card };
	}

	/** A restarted server in this process, with the model recording what it is shown. */
	async function restart(dataDir: string) {
		const seen: string[] = [];
		hamkey = await startHamkey({ dataDir, extensions: [], extraTools: [] });
		hamkey.faux.setResponses(
			Array.from({ length: 4 }, () => (context: { messages: unknown[] }) => (seen.push(JSON.stringify(context.messages)), reply("Pasta it is."))) as never,
		);
		return seen;
	}

	/** The Bot was told of the pick once, the thread shows it once, and the Card is settled. */
	async function appliedOnce(seen: string[]) {
		const view = await eventually(async () => {
			const v: View = await (await hamkey!.ann.get(`/api/bots/${BOT}`)).json();
			return !v.busy && v.messages.at(-1)?.text === "Pasta it is." && v.cards[0]?.pending === undefined ? v : undefined;
		}, "the Bot to hear the answer");
		await sleep(300);
		expect(view.messages.filter((m) => m.text === "Chose: Pasta")).toHaveLength(1);
		expect(view.cards[0]).toMatchObject({ status: "chosen", choice: 0 });
		expect(seen).toHaveLength(1);
		expect(seen[0]!.split("Ann chose: Pasta")).toHaveLength(2);
		expect((await tap((p, i) => hamkey!.ann.request(p, i), view.cards[0]!.id, 1)).status).toBe(409);
	}

	it("can be answered after the server is killed, and the answer is applied once", async () => {
		const { folders, server, card } = await withWaitingCard();
		await server.kill();
		const seen = await restart(folders.dataDir);
		const waiting: View = await (await hamkey!.ann.get(`/api/bots/${BOT}`)).json();
		expect(waiting.cards[0]).toMatchObject({ id: card.id, status: "waiting" });
		expect((await tap((p, i) => hamkey!.ann.request(p, i), card.id)).status).toBe(200);
		await appliedOnce(seen);
	});

	for (const point of ["before", "after"] as const) {
		it(`does not lose or repeat an answer when the server is killed ${point} the Bot has been told`, async () => {
			const { folders, server, card } = await withWaitingCard({ holdDelivery: point });
			// The tap never gets a reply: the server dies while delivering it.
			void tap((p, i) => server.request(ann, p, i), card.id).catch(() => {});
			await server.reached("delivery");
			if (point === "after") await server.answered(ann, BOT);
			await server.kill();
			const heard = (await crashes.prompts(folders.control)).filter((p) => p.includes("Ann chose: Pasta"));

			const seen = await restart(folders.dataDir);
			if (point === "before") {
				expect(heard).toHaveLength(0);
				await appliedOnce(seen);
			} else {
				// The first process's Bot already heard it, so the next one delivers nothing new.
				expect(heard).toHaveLength(1);
				const view = await eventually(async () => {
					const v: View = await (await hamkey!.ann.get(`/api/bots/${BOT}`)).json();
					return !v.busy && v.cards[0]?.pending === undefined ? v : undefined;
				}, "the delivery to be recorded");
				await sleep(300);
				expect(view.messages.filter((m) => m.text === "Chose: Pasta")).toHaveLength(1);
				expect(seen).toHaveLength(0);
			}
		});
	}

	for (const point of ["before", "after"] as const) {
		it(`keeps an answer and delivers it once when telling the Bot fails ${point} it arrived`, async () => {
			let failures = 2;
			hamkey = await startHamkey({
				wrapEngine: (engine) => ({
					...engine,
					async sendCardAction(...args) {
						if (point === "after") await engine.sendCardAction(...args);
						if (failures > 0) {
							failures--;
							throw new Error("The store is unwell.");
						}
						if (point === "before") await engine.sendCardAction(...args);
					},
				}),
			});
			const seen: string[] = [];
			hamkey.faux.setResponses([fauxAssistantMessage([fauxToolCall("ask_choice", PASTA)], { stopReason: "toolUse" }), reply("Pick one above.")]);
			await hamkey.ann.send("What for dinner?");
			const card = (await finished(hamkey)).cards[0]!;
			hamkey.faux.setResponses(
				Array.from({ length: 4 }, () => (context: { messages: unknown[] }) => (seen.push(JSON.stringify(context.messages)), reply("Pasta it is."))) as never,
			);
			const log = vi.spyOn(console, "error").mockImplementation(() => {});
			const tapped = await tap((p, i) => hamkey!.ann.request(p, i), card.id);
			// Not an error: the answer is saved, and the Member need not do anything.
			expect(tapped.status).toBe(202);
			expect(await tapped.json()).toEqual({ ok: true, pending: true });
			await appliedOnce(seen);
			expect(failures).toBe(0);
			log.mockRestore();
		});
	}
});
