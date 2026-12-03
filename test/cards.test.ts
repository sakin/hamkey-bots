import { fauxAssistantMessage, fauxText } from "@earendil-works/pi-ai";
import { afterEach, describe, expect, it } from "vitest";
import { LIMITS, validateFields } from "../src/server/cards.ts";
import { validateAnswer } from "../src/server/cards.ts";
import { type Hamkey, startHamkey } from "./harness.ts";
import { call, say } from "./say.ts";

let hamkey: Hamkey | undefined;
afterEach(async () => {
	await hamkey?.stop();
	hamkey = undefined;
});

type Client = Hamkey["ann"];
type CardView = {
	id: string;
	type: string;
	status: string;
	bot: { id: string; name: string };
	fields: { question: string; options: string[] };
	choice?: number;
	answer?: string;
	resolvedBy?: string;
	createdAt: string;
};
type View = { messages: { role: string; text: string; at?: number; sender?: { name: string } }[]; busy: boolean; cards: CardView[] };

const view = async (who: Client, bot = who.primary): Promise<View> => (await who.get(`/api/bots/${bot}`)).json();
const waiting = async (who: Client, bot: string): Promise<CardView[]> => (await view(who, bot)).cards.filter((c) => c.status === "waiting");
const tap = (who: Client, id: string, body: unknown) => who.request(`/api/cards/${id}/actions`, { method: "POST", body: JSON.stringify(body) });

/** Scripts one reply, records what the model was shown, and waits for the thread to settle on that reply. */
async function reply(h: Hamkey, who: Client, bot: string, text: string, act: () => Promise<unknown>) {
	const prompts: string[] = [];
	h.faux.setResponses([
		(context: { messages: unknown[] }) => {
			prompts.push(JSON.stringify(context.messages));
			return fauxAssistantMessage([fauxText(text)]);
		},
	] as never);
	const response = await act();
	for (let i = 0; i < 200; i++) {
		const v = await view(who, bot);
		if (!v.busy && v.messages.at(-1)?.text === text) break;
		await new Promise((r) => setTimeout(r, 25));
	}
	return { prompts, response };
}

/** Asks one Choice Card in the given thread through the Bot's own tool. */
const asking = (h: Hamkey, args: Record<string, unknown>, bot = "primary-ann") =>
	say(h, h.ann, "Ask", [call("ask_choice", args)], bot);

const pasta = { question: "Pasta or curry?", options: ["Pasta", "Curry"] };

describe("Choice Cards in a personal thread", () => {
	it("posts a Choice Card that shows in the thread, and only its Member can answer it", async () => {
		hamkey = await startHamkey();
		const { view: posted } = await asking(hamkey, pasta);
		const [card] = posted.cards;
		expect(card).toMatchObject({ type: "choice", status: "waiting", bot: { id: "primary-ann" }, fields: pasta });
		expect((await waiting(hamkey.ann, "primary-ann")).map((c) => c.id)).toEqual([card!.id]);
		// Ben's view of Ann's thread is refused outright, and a stranger's tap is a 404 like an unknown Card.
		expect((await hamkey.ben.get("/api/bots/primary-ann")).status).toBe(404);
		expect((await tap(hamkey.ben, card!.id, { action: "choose", option: 0 })).status).toBe(404);
		expect((await view(hamkey.ann)).cards[0]!.status).toBe("waiting");
	});

	it("sends a tapped option to the Bot as a structured answer, not as a message Ann typed", async () => {
		hamkey = await startHamkey();
		const { view: posted } = await asking(hamkey, pasta);
		const [card] = posted.cards;
		const { prompts } = await reply(hamkey, hamkey.ann, "primary-ann", "Pasta it is.", () =>
			tap(hamkey!.ann, card!.id, { action: "choose", option: 0 }),
		);
		expect(prompts.at(-1)).toContain('Ann chose: Pasta (answering \\"Pasta or curry?\\")');
		const after = await view(hamkey.ann);
		expect(after.cards[0]).toMatchObject({ status: "chosen", choice: 0, resolvedBy: "Ann" });
		expect(after.messages.at(-1)!.text).toBe("Pasta it is.");
		expect(await waiting(hamkey.ann, "primary-ann")).toEqual([]);
		// The answer is kept in the thread as a labelled line, not as a message in its own words.
		expect(after.messages.some((m) => m.role === "user" && m.text === "Chose: Pasta" && m.sender?.name === "Ann")).toBe(true);
		// A second answer changes nothing.
		expect((await tap(hamkey.ann, card!.id, { action: "choose", option: 1 })).status).toBe(409);
		expect((await view(hamkey.ann)).cards[0]!.choice).toBe(0);
	});

	it("rejects a tap on an option that does not exist, or a malformed index, and keeps the Card waiting", async () => {
		hamkey = await startHamkey();
		const { view: posted } = await asking(hamkey, pasta);
		const [card] = posted.cards;
		for (const body of [{ action: "choose", option: 2 }, { action: "choose", option: -1 }, { action: "choose", option: "0" }, { action: "choose" }]) {
			expect((await tap(hamkey.ann, card!.id, body)).status).toBe(400);
		}
		expect((await view(hamkey.ann)).cards[0]!.status).toBe("waiting");
	});

	it("resolves a Card with the Member's own typed answer, the same way a tap does", async () => {
		hamkey = await startHamkey();
		const { view: posted } = await asking(hamkey, pasta);
		const [card] = posted.cards;
		const { prompts } = await reply(hamkey, hamkey.ann, "primary-ann", "Noted, something else then.", () =>
			tap(hamkey!.ann, card!.id, { action: "answer", text: "  Neither, a salad  " }),
		);
		expect(prompts.at(-1)).toContain('Ann answered \\"Neither, a salad\\" (to \\"Pasta or curry?\\")');
		const after = await view(hamkey.ann);
		expect(after.cards[0]).toMatchObject({ status: "answered", answer: "Neither, a salad", resolvedBy: "Ann" });
		expect(after.cards[0]!.choice).toBeUndefined();
		expect(after.messages.some((m) => m.role === "user" && m.text === "Answered: Neither, a salad" && m.sender?.name === "Ann")).toBe(true);
		expect((await tap(hamkey.ann, card!.id, { action: "choose", option: 0 })).status).toBe(409);
	});

	it("refuses a typed answer that is too long, not plain text, empty or more than one line, and keeps the Card waiting", async () => {
		hamkey = await startHamkey();
		const { view: posted } = await asking(hamkey, pasta);
		const [card] = posted.cards;
		const bad = [
			"x".repeat(LIMITS.answer + 1),
			"<b>salad</b>",
			"salad &amp; soup",
			"line one\nline two",
			"   ",
			"",
			"bell\u0007",
		];
		for (const text of bad) {
			expect((await tap(hamkey.ann, card!.id, { action: "answer", text })).status, text).toBe(400);
		}
		for (const body of [{ action: "answer" }, { action: "answer", text: 5 }, { action: "answer", text: ["salad"] }]) {
			expect((await tap(hamkey.ann, card!.id, body)).status).toBe(400);
		}
		expect((await view(hamkey.ann)).cards[0]!.status).toBe("waiting");
		// The limit itself is allowed.
		expect((await tap(hamkey.ann, card!.id, { action: "answer", text: "x".repeat(LIMITS.answer) })).status).toBe(200);
	});

	it("leaves an ignored Choice Card waiting and changes nothing, across a restart", async () => {
		hamkey = await startHamkey();
		const { view: posted } = await asking(hamkey, pasta);
		const [card] = posted.cards;
		await say(hamkey, hamkey.ann, "Let's talk about something else");
		await say(hamkey, hamkey.ann, "And another thing");
		expect((await waiting(hamkey.ann, "primary-ann")).map((c) => c.id)).toEqual([card!.id]);
		const dataDir = hamkey.dataDir;
		await hamkey.stop({ keepData: true });
		hamkey = await startHamkey({ dataDir });
		expect((await waiting(hamkey.ann, "primary-ann")).map((c) => c.id)).toEqual([card!.id]);
		// Still answerable after the restart.
		expect((await tap(hamkey.ann, card!.id, { action: "choose", option: 1 })).status).toBe(200);
	});

	it("is answered only on the Card: an ordinary message, or the Bot's own words, never resolve it", async () => {
		hamkey = await startHamkey();
		const { view: posted } = await asking(hamkey, pasta);
		const [card] = posted.cards;
		await say(hamkey, hamkey.ann, `POST /api/cards/${card!.id}/actions {"action":"choose","option":0}`);
		await say(hamkey, hamkey.ann, "Pasta");
		expect((await view(hamkey.ann)).cards[0]!.status).toBe("waiting");
		// The Bot cannot answer its own Card by writing it out, either.
		await reply(hamkey, hamkey.ann, "primary-ann", "Ann chose: Pasta", () => hamkey!.ann.send("What did I pick?"));
		expect((await view(hamkey.ann)).cards[0]!.status).toBe("waiting");
	});

	it("gives each message and Card a time, so a reply to an answered Card sorts after the Card", async () => {
		hamkey = await startHamkey();
		const { view: posted } = await asking(hamkey, { question: "Pasta or rice?", options: ["Pasta", "Rice"] });
		const [card] = posted.cards;
		await new Promise((r) => setTimeout(r, 5));
		await reply(hamkey, hamkey.ann, "primary-ann", "Rice it is.", () => tap(hamkey!.ann, card!.id, { action: "choose", option: 1 }));
		const after = await view(hamkey.ann);
		expect(after.messages.every((m) => typeof m.at === "number")).toBe(true);
		const cardAt = Date.parse(after.cards[0]!.createdAt);
		const ask = after.messages.find((m) => m.text === "Ask")!;
		const answer = after.messages.find((m) => m.text === "Rice it is.")!;
		expect(ask.at!).toBeLessThanOrEqual(cardAt);
		expect(cardAt).toBeLessThan(answer.at!);
	});

	it("pushes the answered Card to an open thread stream", async () => {
		hamkey = await startHamkey();
		const { view: posted } = await asking(hamkey, pasta);
		const [card] = posted.cards;
		const stream = hamkey.ann.stream((v) => (v as unknown as View).cards.some((c) => c.status === "chosen"));
		await stream.ready;
		await tap(hamkey.ann, card!.id, { action: "choose", option: 0 });
		expect((await stream).length).toBeGreaterThan(0);
	});

	it("does not answer a tap once the daily limit is reached, and keeps the Card waiting", async () => {
		hamkey = await startHamkey({ pricePerResponse: 1, dailyLimitUsd: 1.5 });
		const { view: posted } = await asking(hamkey, { question: "A or B?", options: ["A", "B"] });
		const [card] = posted.cards;
		expect((await tap(hamkey.ann, card!.id, { action: "choose", option: 0 })).status).toBe(429);
		expect((await tap(hamkey.ann, card!.id, { action: "answer", text: "C" })).status).toBe(429);
		expect((await view(hamkey.ann)).cards[0]!.status).toBe("waiting");
	});

	it("refuses a Card whose Member is named but is not this thread's Member, and posts nothing", async () => {
		hamkey = await startHamkey();
		const { view: after } = await asking(hamkey, { ...pasta, member: "Ben" });
		expect(after.cards).toEqual([]);
		expect(await waiting(hamkey.ann, "primary-ann")).toEqual([]);
	});
});

describe("Choice Cards in a shared thread", () => {
	it("lets either Member answer a Card left open to both, once, and shows who answered to both", async () => {
		hamkey = await startHamkey();
		const { view: posted } = await say(hamkey, hamkey.ann, "What for dinner?", [call("ask_choice", { question: "Which night out?", options: ["Friday", "Saturday", "Sunday"] })], "meal-planner");
		const [card] = posted.cards;
		expect((await waiting(hamkey.ann, "meal-planner")).map((c) => c.id)).toEqual([card!.id]);
		expect((await waiting(hamkey.ben, "meal-planner")).map((c) => c.id)).toEqual([card!.id]);

		const { prompts } = await reply(hamkey, hamkey.ben, "meal-planner", "Saturday then.", () => tap(hamkey!.ben, card!.id, { action: "choose", option: 1 }));
		expect(prompts.at(-1)).toContain("Ben chose: Saturday");
		expect((await tap(hamkey.ann, card!.id, { action: "choose", option: 0 })).status).toBe(409);
		for (const who of [hamkey.ann, hamkey.ben]) {
			const v = await view(who, "meal-planner");
			expect(v.cards[0]).toMatchObject({ status: "chosen", choice: 1, resolvedBy: "Ben" });
			expect(v.messages.some((m) => m.text === "Chose: Saturday" && m.sender?.name === "Ben")).toBe(true);
		}
	});

	it("addresses a Card to one Member, so only that Member sees it and only they can answer", async () => {
		hamkey = await startHamkey();
		const { view: posted } = await say(
			hamkey,
			hamkey.ann,
			"When are you free?",
			[call("ask_choice", { question: "Which evening?", options: ["Tuesday", "Thursday"], member: "ben" })],
			"meal-planner",
		);
		// Ben sees the Card; Ann does not, and her tap is refused as if the Card did not exist.
		expect(posted.cards).toEqual([]);
		const [card] = (await view(hamkey.ben, "meal-planner")).cards;
		expect(await waiting(hamkey.ann, "meal-planner")).toEqual([]);
		expect((await view(hamkey.ann, "meal-planner")).cards).toEqual([]);
		expect((await tap(hamkey.ann, card!.id, { action: "choose", option: 0 })).status).toBe(404);
		expect((await view(hamkey.ben, "meal-planner")).cards.map((c) => c.id)).toEqual([card!.id]);
		expect((await tap(hamkey.ben, card!.id, { action: "choose", option: 1 })).status).toBe(200);
		expect((await view(hamkey.ben, "meal-planner")).cards[0]).toMatchObject({ status: "chosen", resolvedBy: "Ben" });
	});

	it("posts one Card per Member, each answerable only by its Member", async () => {
		hamkey = await startHamkey();
		await say(hamkey, hamkey.ann, "Availability?", [call("ask_choice", { question: "Ann, which evening?", options: ["Tuesday", "Thursday"], member: "Ann" })], "meal-planner");
		await say(hamkey, hamkey.ann, "Availability?", [call("ask_choice", { question: "Ben, which evening?", options: ["Tuesday", "Thursday"], member: "ben" })], "meal-planner");
		const annCards = await waiting(hamkey.ann, "meal-planner");
		const benCards = await waiting(hamkey.ben, "meal-planner");
		expect(annCards.map((c) => c.fields.question)).toEqual(["Ann, which evening?"]);
		expect(benCards.map((c) => c.fields.question)).toEqual(["Ben, which evening?"]);
		expect((await tap(hamkey.ben, annCards[0]!.id, { action: "choose", option: 0 })).status).toBe(404);
	});

	it("refuses a Card for a Member who is not in the household, and posts nothing", async () => {
		hamkey = await startHamkey();
		const { view: posted } = await say(hamkey, hamkey.ann, "Who?", [call("ask_choice", { question: "Which?", options: ["A", "B"], member: "Carol" })], "meal-planner");
		expect(posted.cards).toEqual([]);
		expect(await waiting(hamkey.ben, "meal-planner")).toEqual([]);
	});

	it("labels a typed answer in a shared thread with the Member who wrote it", async () => {
		hamkey = await startHamkey();
		const { view: posted } = await say(hamkey, hamkey.ann, "Dinner?", [call("ask_choice", { question: "Anything you dislike?", options: ["Nothing", "Fish"] })], "meal-planner");
		const [card] = posted.cards;
		await reply(hamkey, hamkey.ben, "meal-planner", "Noted, no mussels.", () => tap(hamkey!.ben, card!.id, { action: "answer", text: "No mussels" }));
		const v = await view(hamkey.ann, "meal-planner");
		expect(v.messages.some((m) => m.text === "Answered: No mussels" && m.sender?.name === "Ben")).toBe(true);
		expect(v.cards[0]).toMatchObject({ status: "answered", answer: "No mussels", resolvedBy: "Ben" });
	});
});

describe("forged and out-of-place answers", () => {
	it("rejects a stranger's answer exactly like an unknown Card, and changes nothing", async () => {
		hamkey = await startHamkey();
		const { view: posted } = await asking(hamkey, pasta);
		const [card] = posted.cards;
		const stranger = await tap(hamkey.ben, card!.id, { action: "choose", option: 0 });
		const unknown = await tap(hamkey.ben, "card-doesnotexist", { action: "choose", option: 0 });
		expect(stranger.status).toBe(404);
		expect(unknown.status).toBe(404);
		expect(await stranger.json()).toEqual(await unknown.json());
		// Claiming to be Ann in the body changes nothing: identity comes from the request.
		expect((await tap(hamkey.ben, card!.id, { action: "choose", option: 0, member: "ann", by: "ann" })).status).toBe(404);
		expect((await view(hamkey.ann)).cards[0]!.status).toBe("waiting");
	});

	it("rejects an unknown identity, an unknown action, and a repeated answer", async () => {
		hamkey = await startHamkey();
		const { view: posted } = await asking(hamkey, pasta);
		const [card] = posted.cards;
		expect((await tap(hamkey.asTailscale("stranger@example.com"), card!.id, { action: "choose", option: 0 })).status).toBe(403);
		for (const body of [{}, { action: "delete" }, { action: 5 }, { action: "approve" }, { action: "approve", option: 0 }, { action: "choose\n", option: 0 }]) {
			expect((await tap(hamkey.ann, card!.id, body)).status).toBe(400);
		}
		expect((await tap(hamkey.ann, card!.id, { action: "choose", option: 0 })).status).toBe(200);
		expect((await tap(hamkey.ann, card!.id, { action: "choose", option: 0 })).status).toBe(409);
		expect((await tap(hamkey.ann, card!.id, { action: "answer", text: "Curry" })).status).toBe(409);
		expect((await view(hamkey.ann)).cards[0]!.status).toBe("chosen");
	});

	it("does not expose a Card's internal thread", async () => {
		hamkey = await startHamkey();
		const { view: posted } = await asking(hamkey, pasta);
		const [card] = posted.cards;
		expect(Object.keys(card!).sort()).toEqual(["bot", "createdAt", "fields", "id", "status", "type"].sort());
		expect(JSON.stringify(card)).not.toContain("thread");
	});

	it("does not let Ben see Ann's Cards in her thread or in his own", async () => {
		hamkey = await startHamkey();
		const { view: posted } = await asking(hamkey, pasta);
		const [card] = posted.cards;
		expect((await view(hamkey.ben, "primary-ben")).cards).toEqual([]);
		expect(JSON.stringify(await (await hamkey.ben.get("/api/bots/primary-ben")).json())).not.toContain(card!.id);
	});
});

describe("a Bot cannot post a bad Card", () => {
	it("stores nothing for a Choice Card that breaks the catalog", async () => {
		hamkey = await startHamkey();
		const bad = [
			{ question: "One option?", options: ["Only"] },
			{ question: "Seven?", options: ["1", "2", "3", "4", "5", "6", "7"] },
			{ question: "<script>alert(1)</script>", options: ["A", "B"] },
			{ question: "Fine?", options: ["<b>A</b>", "B"] },
			{ question: "Fine?", options: ["x".repeat(LIMITS.option + 1), "B"] },
			{ question: "q".repeat(LIMITS.question + 1), options: ["A", "B"] },
			{ question: "Same?", options: ["A", "a"] },
			{ question: "Extra?", options: ["A", "B"], href: "https://evil.example" },
		];
		for (const args of bad) await asking(hamkey, args);
		expect(await waiting(hamkey.ann, "primary-ann")).toEqual([]);
		expect((await view(hamkey.ann)).cards).toEqual([]);
	});

	it("stops a Bot from burying a Member in Cards", async () => {
		hamkey = await startHamkey();
		for (let i = 0; i < 22; i++) await asking(hamkey, { question: `Question ${i}?`, options: ["A", "B"] });
		expect(await waiting(hamkey.ann, "primary-ann")).toHaveLength(20);
	});
});

describe("the Card catalog", () => {
	it("accepts exactly the listed fields", () => {
		expect(validateFields("choice", { question: " Which? ", options: ["A", " B "] })).toEqual({ question: "Which?", options: ["A", "B"] });
	});

	it("rejects unknown types, extra or missing fields and wrong types", () => {
		expect(() => validateFields("form", { question: "Q?", options: ["A", "B"] })).toThrow(/Unknown Card type/);
		expect(() => validateFields("html", { html: "<b>x</b>" })).toThrow();
		expect(() => validateFields("choice", { question: "Q?", options: ["A", "B"], onclick: "x" })).toThrow(/no field/);
		expect(() => validateFields("choice", { question: "Q?" })).toThrow(/required/);
		expect(() => validateFields("choice", { question: 5, options: ["A", "B"] })).toThrow(/text/);
		expect(() => validateFields("choice", { question: "Q?", options: "A,B" })).toThrow();
		expect(() => validateFields("choice", { question: "Q?", options: ["A", 2] })).toThrow();
		expect(() => validateFields("choice", null)).toThrow();
		expect(() => validateFields("choice", [])).toThrow();
		// An own "__proto__" key is an extra field like any other.
		expect(() => validateFields("choice", JSON.parse(`{"question":"Q?","options":["A","B"],"__proto__":{"a":1}}`))).toThrow(/no field/);
	});

	it("rejects HTML, script and other markup in any text", () => {
		for (const payload of [
			"<script>alert(1)</script>",
			"<img src=x onerror=alert(1)>",
			"</p><iframe src=//evil></iframe>",
			"a > b",
			"&lt;script&gt;",
			"&#60;script&#62;",
			"&#x3c;b&#x3e;",
			"bell\u0007char",
			"null\u0000byte",
		]) {
			expect(() => validateFields("choice", { question: payload, options: ["A", "B"] }), payload).toThrow(/plain text/);
			expect(() => validateFields("choice", { question: "Q?", options: ["A", payload] }), payload).toThrow(/plain text/);
			expect(() => validateAnswer(payload), payload).toThrow(/plain text/);
		}
	});

	it("keeps ordinary punctuation and other languages", () => {
		expect(validateFields("choice", { question: "Café ou thé? (Ça va) \"oui\" 5 + 5 = 10 & more", options: ["日本語", "Ñandú!"] })).toBeTruthy();
		expect(validateAnswer("Ça va, merci & 5 + 5 = 10")).toBe("Ça va, merci & 5 + 5 = 10");
	});

	it("enforces length and option-count limits", () => {
		expect(() => validateFields("choice", { question: "Q?", options: [] })).toThrow(/options/);
		expect(() => validateFields("choice", { question: "Q?", options: ["A"] })).toThrow(/options/);
		expect(validateFields("choice", { question: "Q?", options: ["1", "2", "3", "4", "5", "6"] })).toBeTruthy();
		expect(() => validateFields("choice", { question: "Q?", options: ["1", "2", "3", "4", "5", "6", "7"] })).toThrow(/options/);
		expect(() => validateAnswer("   ")).toThrow(/empty/);
		expect(() => validateAnswer("x".repeat(LIMITS.answer + 1))).toThrow(/limit/);
		expect(validateAnswer("x".repeat(LIMITS.answer))).toHaveLength(LIMITS.answer);
	});

	it("keeps a typed answer to one line", () => {
		expect(() => validateAnswer("one\ntwo")).toThrow(/line breaks/);
		expect(() => validateAnswer("one\r\ntwo")).toThrow(/line breaks/);
		expect(validateAnswer("  one two  ")).toBe("one two");
	});
});
