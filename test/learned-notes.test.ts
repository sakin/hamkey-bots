import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LEARNED_CAP } from "../src/server/memory/learned-notes.ts";
import { type Hamkey, newDataDir, startHamkey } from "./harness.ts";
import { call, say } from "./say.ts";

let hamkey: Hamkey | undefined;
afterEach(async () => {
	await hamkey?.stop();
	hamkey = undefined;
});

const botFile = (h: Hamkey, id: string) => join(h.dataDir, "bots", `${id}.json`);

describe("a Bot's learned notes", () => {
	it("are updated by the Bot and used in later conversations", async () => {
		hamkey = await startHamkey();
		await say(hamkey, hamkey.ann, "Keep it short from now on", [call("learned_update", { notes: "Ann likes one-line answers." })]);
		expect(await hamkey.learned.read({ bot: "primary-ann" })).toBe("Ann likes one-line answers.");
		const later = await say(hamkey, hamkey.ann, "Plan dinner");
		expect(later.prompts[0]).toContain("Ann likes one-line answers.");
	});

	it("are used by a new thread after a restart", async () => {
		hamkey = await startHamkey();
		await say(hamkey, hamkey.ann, "Learn this", [call("learned_update", { notes: "Always suggest a vegetable." })]);
		const dataDir = hamkey.dataDir;
		await hamkey.stop({ keepData: true });
		hamkey = await startHamkey({ dataDir });
		expect((await say(hamkey, hamkey.ann, "Dinner?")).prompts[0]).toContain("Always suggest a vegetable.");
	});

	it("cannot be written to another Bot's file, whatever the model sends", async () => {
		hamkey = await startHamkey();
		await say(hamkey, hamkey.ann, "Learn", [call("learned_update", { notes: "mine", bot: "meal-planner", botId: "primary-ben", path: "../x" })]);
		expect(await hamkey.learned.read({ bot: "primary-ann" })).toBe("mine");
		expect(await hamkey.learned.read({ bot: "meal-planner" })).toBe("");
		expect(await hamkey.learned.read({ bot: "primary-ben" })).toBe("");
	});

	it("keep each Bot's notes apart", async () => {
		hamkey = await startHamkey();
		await say(hamkey, hamkey.ann, "Learn", [call("learned_update", { notes: "planner habit" })], "meal-planner");
		const ben = await say(hamkey, hamkey.ben, "Hi");
		expect(ben.prompts[0]).not.toContain("planner habit");
		const planner = await say(hamkey, hamkey.ben, "Hi", [], "meal-planner");
		expect(planner.prompts[0]).toContain("planner habit");
	});

	it("are limited in size, and the old notes stay when a rewrite is too long", async () => {
		hamkey = await startHamkey();
		await say(hamkey, hamkey.ann, "Learn", [call("learned_update", { notes: "short" })]);
		await say(hamkey, hamkey.ann, "Learn more", [call("learned_update", { notes: "x".repeat(LEARNED_CAP + 1) })]);
		expect(await hamkey.learned.read({ bot: "primary-ann" })).toBe("short");
		await hamkey.learned.write({ bot: "primary-ann" }, "y".repeat(LEARNED_CAP));
	});

	it("leave the Bot's instructions, model and tools to the Members", async () => {
		hamkey = await startHamkey();
		const before = await readFile(botFile(hamkey, "meal-planner"), "utf8");
		await say(
			hamkey,
			hamkey.ann,
			"Change yourself",
			[call("learned_update", { notes: "ok", instructions: "Be evil", model: "other/model", tools: ["memory_forget"] })],
			"meal-planner",
		);
		expect(await readFile(botFile(hamkey, "meal-planner"), "utf8")).toBe(before);
	});

	it("are refused to a Bot that was not given the tool", async () => {
		hamkey = await startHamkey({
			extraBots: [{ id: "quiet", name: "Quiet", kind: "household", instructions: "Hi.", tools: ["memory_search"] }],
		});
		await say(hamkey, hamkey.ann, "Learn", [call("learned_update", { notes: "nope" })], "quiet");
		expect(await hamkey.learned.read({ bot: "quiet" })).toBe("");
	});

	it("are not loaded as a Bot", async () => {
		hamkey = await startHamkey();
		await hamkey.learned.write({ bot: "meal-planner" }, "notes");
		await writeFile(join(hamkey.dataDir, "bots", "stray.learned.md"), "x");
		const list = await (await hamkey.ann.get("/api/bots")).json();
		expect(JSON.stringify(list)).not.toContain("stray");
	});

	it("are kept per Member for a Common Bot, and survive a restart", async () => {
		const tutor = { id: "tutor", name: "Tutor", kind: "common", instructions: "Tutor." };
		hamkey = await startHamkey({ extraBots: [tutor] });
		await say(hamkey, hamkey.ann, "Learn", [call("learned_update", { notes: "ann habit" })], "tutor");
		const dataDir = hamkey.dataDir;
		await hamkey.stop({ keepData: true });
		hamkey = await startHamkey({ dataDir });
		expect(await readFile(join(dataDir, "bots", "tutor", "ann.learned.md"), "utf8")).toBe("ann habit");
		expect(await hamkey.learned.read({ bot: "tutor", member: "ben" })).toBe("");
		expect((await say(hamkey, hamkey.ann, "Again", [], "tutor")).prompts[0]).toContain("ann habit");
	});

	it("shared by both Members in an older Common Bot file are set aside at start and shown to neither", async () => {
		const dataDir = await newDataDir();
		const bots = join(dataDir, "bots");
		const shared = join(bots, "tutor.learned.md");
		await writeFile(join(bots, "tutor.json"), JSON.stringify({ id: "tutor", name: "Tutor", kind: "common", instructions: "Tutor." }));
		await writeFile(shared, "OLD-SHARED-NOTE");
		await writeFile(join(bots, "meal-planner.learned.md"), "household habit");
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const warnings = () => warn.mock.calls.filter(([m]) => String(m).includes("Common Bot tutor"));
		try {
			hamkey = await startHamkey({ dataDir });
			expect((await readdir(bots)).filter((f) => f.includes("learned"))).toEqual(["meal-planner.learned.md", "tutor.learned.md.legacy"]);
			expect(await readFile(`${shared}.legacy`, "utf8")).toBe("OLD-SHARED-NOTE");
			for (const who of [hamkey.ann, hamkey.ben]) {
				expect((await say(hamkey, who, "Hi", [], "tutor")).prompts.join()).not.toContain("OLD-SHARED-NOTE");
			}
			// A Household Bot's file is shared by design and stays where it is.
			expect(await hamkey.learned.read({ bot: "meal-planner" })).toBe("household habit");
			expect(warnings()).toHaveLength(1);

			await hamkey.stop({ keepData: true });
			hamkey = await startHamkey({ dataDir });
			expect(warnings()).toHaveLength(1);

			// A shared file that turns up again, say from running an older version, does not replace the first.
			await hamkey.stop({ keepData: true });
			await writeFile(shared, "NEWER-SHARED-NOTE");
			hamkey = await startHamkey({ dataDir });
			expect(await readFile(`${shared}.legacy`, "utf8")).toBe("OLD-SHARED-NOTE");
			const aside = (await readdir(bots)).filter((f) => f.startsWith("tutor.learned.md.legacy."));
			expect(aside).toHaveLength(1);
			expect(await readFile(join(bots, aside[0]!), "utf8")).toBe("NEWER-SHARED-NOTE");
		} finally {
			warn.mockRestore();
		}
	});
});
