/**
 * Reusable steps for tests that walk a household through Hamkey the way Members do: tell a Primary Bot a fact, send or
 * answer a Card in a Bot's thread with a scripted model, and script research. The meal planner test uses them, and so
 * can the v1 finish line test. Everything goes through the HTTP API a Member's phone uses; only the model's replies
 * are scripted.
 */
import { fauxAssistantMessage, fauxText } from "@earendil-works/pi-ai";
import type { Scope } from "../src/server/memory/memory.ts";
import { FakeWeb } from "./fake-web.ts";
import type { Hamkey } from "./harness.ts";
import { call, type Client, say } from "./say.ts";

export const reply = (text: string) => fauxAssistantMessage([fauxText(text)]);

/** Members as the tests see them: which client, and which scope their personal facts live in. */
export type Person = { id: string; name: string; client: Client; scope: Scope };
export const people = (h: Hamkey): { ann: Person; ben: Person } => ({
	ann: { id: "ann", name: "Ann", client: h.ann, scope: { kind: "member", member: "ann" } },
	ben: { id: "ben", name: "Ben", client: h.ben, scope: { kind: "member", member: "ben" } },
});

/** A Member tells their Primary Bot a fact, which is saved to their personal memory. */
export async function tell(h: Hamkey, who: Person, fact: string): Promise<void> {
	await say(h, who.client, `Remember: ${fact}`, [call("memory_save", { fact })]);
	if (!(await h.memory.loadSummary([who.scope])).some((f) => f.text === fact)) throw new Error(`The fact was not saved: ${fact}`);
}

/** What the model was shown at one request: everything as text, and the tools it was offered. */
export type Seen = { messages: string; tools: string[] };

export type CardView = { id: string; status: string; fields: { question: string; options: string[] }; choice?: number; answer?: string; resolvedBy?: string };
export type View = { messages: { role: string; text: string; sender?: { name: string } }[]; busy: boolean; error?: string; cards: CardView[] };

export const view = async (who: Client, bot: string): Promise<View> => (await who.get(`/api/bots/${bot}`)).json();

/**
 * Scripts the model one response per request, in order, recording what each request showed it, then does `act`, which
 * adds the line `heard` to the thread, and waits for the Bot to finish. A research request is a request too, so a
 * script lists them in the order they happen: the Bot's call, then the Research Bot's replies, then the Bot's next
 * call. After the script, a few spare answers keep a stray request from hanging.
 */
async function run(h: Hamkey, bot: string, who: Client, heard: string, act: () => Promise<Response>, steps: unknown[]) {
	const seen: Seen[] = [];
	type Sys = { role: string; toolsAdded?: { name: string }[]; toolsRemoved?: { name: string }[] };
	const record = (message: unknown) => (context: { messages: Sys[] }) => {
		const offered = new Set<string>();
		for (const m of context.messages) if (m.role === "system") {
			for (const t of m.toolsAdded ?? []) offered.add(t.name);
			for (const t of m.toolsRemoved ?? []) offered.delete(t.name);
		}
		seen.push({ messages: JSON.stringify(context.messages), tools: [...offered] });
		return message as ReturnType<typeof fauxAssistantMessage>;
	};
	h.faux.setResponses([...steps.map(record), ...Array.from({ length: 4 }, () => record(reply("Done.")))] as never);
	const acted = await act();
	if (!acted.ok) throw new Error(`The request failed with ${acted.status}`);
	let now: View = { messages: [], busy: true, cards: [] };
	for (let i = 0; i < 600; i++) {
		now = await view(who, bot);
		const at = now.messages.findLastIndex((m) => m.role === "user" && m.text === heard);
		if (!now.busy && at !== -1 && (now.messages.at(-1)!.role === "assistant" || now.error !== undefined) && now.messages.length > at + 1) break;
		await new Promise((r) => setTimeout(r, 25));
	}
	if (now.busy) throw new Error("The Bot did not finish answering.");
	return { seen, view: now };
}

/** A Member writes in a Bot's thread. */
export const converse = (h: Hamkey, bot: string, who: Client, text: string, steps: unknown[]) =>
	run(h, bot, who, text, () => who.send(text, undefined, bot), steps);

/** A Member answers a Choice Card in a Bot's thread, by tapping an option (its text) or by typing their own answer. */
export function answerCard(h: Hamkey, bot: string, who: Client, card: CardView, answer: { tap: string } | { type: string }, steps: unknown[]) {
	const body = "tap" in answer ? { action: "choose", option: card.fields.options.indexOf(answer.tap) } : { action: "answer", text: answer.type };
	const heard = "tap" in answer ? `Chose: ${answer.tap}` : `Answered: ${answer.type}`;
	const act = () => who.request(`/api/cards/${card.id}/actions`, { method: "POST", body: JSON.stringify(body) });
	return run(h, bot, who, heard, act, steps);
}

/** Steps for one research request: the Bot's call, then the Research Bot searches, opens a result and answers. */
export const researchFor = (request: string, query: string, url: string, answer: string) => [
	call("research", { request }),
	call("web_search", { query }),
	call("web_open", { url }),
	reply(answer),
];

/** A web with one recipe search and its page. */
export const recipeWeb = (query: string, url: string, title: string, text: string) =>
	new FakeWeb().onSearch(query, [{ url, title, snippet: text.slice(0, 60) }]).onPage(url, { title, text });
