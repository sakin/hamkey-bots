import { fauxAssistantMessage, fauxText } from "@earendil-works/pi-ai";
import { cp, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "vite";
import { afterEach, describe, expect, it } from "vitest";
import { GENERIC_PUSH } from "../src/server/push.ts";
import { type Hamkey, startHamkey } from "./harness.ts";
import { call, say } from "./say.ts";

let hamkey: Hamkey | undefined;
afterEach(async () => {
	await hamkey?.stop();
	hamkey = undefined;
});

type Client = Hamkey["ann"];
const b64 = (bytes: number, fill: number) => Buffer.alloc(bytes, fill).toString("base64url");
const subscription = (name: string) => ({ endpoint: `https://push.example.com/send/${name}`, keys: { p256dh: b64(65, 4), auth: b64(16, 7) } });
const register = (who: Client, body: unknown) => who.request("/api/push/subscriptions", { method: "POST", body: JSON.stringify(body) });
const unregister = (who: Client, endpoint: string) => who.request("/api/push/subscriptions", { method: "DELETE", body: JSON.stringify({ endpoint }) });
const bots = async (who: Client): Promise<{ id: string; waiting: number }[]> => (await (await who.get("/api/bots")).json()).bots;

/** Both Members have a phone registered. */
async function bothSubscribed(h: Hamkey) {
	expect((await register(h.ann, subscription("ann-phone"))).status).toBe(201);
	expect((await register(h.ben, subscription("ben-phone"))).status).toBe(201);
}

const SECRETS = ["QUESTION-TEXT-PELICAN", "OPTION-TEXT-OTTER", "INSTRUCTIONS-MARMOT", "BOTNAME-WOMBAT", "REPLY-TEXT-HERON"];
const KITCHEN = { id: "kitchen", name: "BOTNAME-WOMBAT", kind: "household", instructions: "INSTRUCTIONS-MARMOT", tools: ["ask_choice"] };
const PASTA = { question: "A or B?", options: ["A", "B"] };
const card = (id: string, addressees = ["ann"]) => ({ id, type: "choice" as const, thread: "1", botId: "primary-ann", addressees, fields: PASTA });
const ANN_PHONE = subscription("ann-phone").endpoint;
const BEN_PHONE = subscription("ben-phone").endpoint;

describe("registering for push", () => {
	it("offers the public key, and keeps the VAPID pair in the data folder with mode 600", async () => {
		hamkey = await startHamkey();
		const { key } = await (await hamkey.ann.get("/api/push/key")).json();
		expect(key).toMatch(/^[A-Za-z0-9_-]{80,}$/);
		const file = join(hamkey.dataDir, "vapid.json");
		expect((await stat(file)).mode & 0o777).toBe(0o600);
		const stored = JSON.parse(await readFile(file, "utf8"));
		expect(stored.publicKey).toBe(key);
		// Made once: a restart serves the same key, or every phone would have to subscribe again.
		const dir = hamkey.dataDir;
		await hamkey.stop({ keepData: true });
		hamkey = await startHamkey({ dataDir: dir });
		expect((await (await hamkey.ben.get("/api/push/key")).json()).key).toBe(key);
	});

	it("stores a valid subscription for the requesting Member and removes it again", async () => {
		hamkey = await startHamkey();
		expect((await register(hamkey.ann, subscription("a"))).status).toBe(201);
		expect(await hamkey.pushService.subscriptionsFor("ann")).toEqual([subscription("a")]);
		expect(await hamkey.pushService.subscriptionsFor("ben")).toEqual([]);
		// Registering the same device twice keeps one.
		await register(hamkey.ann, subscription("a"));
		expect(await hamkey.pushService.subscriptionsFor("ann")).toHaveLength(1);
		expect((await unregister(hamkey.ann, subscription("a").endpoint)).status).toBe(200);
		expect(await hamkey.pushService.subscriptionsFor("ann")).toEqual([]);
	});

	it("never lets one Member register for, or remove, the other's device", async () => {
		hamkey = await startHamkey();
		await register(hamkey.ann, subscription("a"));
		// A member field in the body is ignored; Ben's registration is Ben's.
		await register(hamkey.ben, { ...subscription("b"), member: "ann" });
		expect((await hamkey.pushService.subscriptionsFor("ann")).map((s) => s.endpoint)).toEqual([subscription("a").endpoint]);
		await unregister(hamkey.ben, subscription("a").endpoint);
		expect(await hamkey.pushService.subscriptionsFor("ann")).toHaveLength(1);
		// A phone handed over: the same device registered by Ben moves to Ben.
		await register(hamkey.ben, subscription("a"));
		expect(await hamkey.pushService.subscriptionsFor("ann")).toEqual([]);
		expect(await hamkey.pushService.subscriptionsFor("ben")).toHaveLength(2);
	});

	it("refuses subscriptions of the wrong shape", async () => {
		hamkey = await startHamkey();
		const good = subscription("a");
		const bad: unknown[] = [
			undefined,
			{},
			{ ...good, endpoint: "http://push.example.com/a" },
			{ ...good, endpoint: "https://localhost/a" },
			{ ...good, endpoint: "https://127.0.0.1/a" },
			{ ...good, endpoint: "https://192.168.1.5/a" },
			{ ...good, endpoint: "https://user:pw@push.example.com/a" },
			{ ...good, endpoint: "not a url" },
			{ ...good, endpoint: `https://push.example.com/${"a".repeat(1100)}` },
			{ endpoint: good.endpoint },
			{ endpoint: good.endpoint, keys: { p256dh: good.keys.p256dh } },
			{ endpoint: good.endpoint, keys: { ...good.keys, p256dh: b64(10, 1) } },
			{ endpoint: good.endpoint, keys: { ...good.keys, auth: b64(32, 1) } },
			{ endpoint: good.endpoint, keys: { ...good.keys, auth: "not base64url!" } },
		];
		for (const body of bad) expect((await register(hamkey.ann, body)).status, JSON.stringify(body)).toBe(400);
		expect((await register(hamkey.ann, { ...good, padding: "x".repeat(5000) })).status).toBe(413);
		expect(await hamkey.pushService.subscriptionsFor("ann")).toEqual([]);
	});

	it("keeps at most ten devices for a Member, dropping the oldest", async () => {
		hamkey = await startHamkey();
		for (let i = 0; i < 12; i++) await register(hamkey.ann, subscription(`d${i}`));
		const kept = (await hamkey.pushService.subscriptionsFor("ann")).map((s) => s.endpoint);
		expect(kept).toHaveLength(10);
		expect(kept[0]).toBe(subscription("d2").endpoint);
	});

	it("answers an unknown identity with 403", async () => {
		hamkey = await startHamkey();
		const stranger = hamkey.asTailscale("nobody@example.com");
		expect((await stranger.get("/api/push/key")).status).toBe(403);
		expect((await register(stranger, subscription("a"))).status).toBe(403);
	});
});

describe("when a push is sent", () => {
	it("pushes a Choice Card in a personal thread to its Member alone", async () => {
		hamkey = await startHamkey();
		await bothSubscribed(hamkey);
		await say(hamkey, hamkey.ann, "Which?", [call("ask_choice", PASTA)]);
		await hamkey.pushService.idle();
		expect(hamkey.push.endpoints).toEqual([ANN_PHONE]);
	});

	it("pushes a shared thread's Choice Card to the Members it is addressed to: the one named, or both", async () => {
		hamkey = await startHamkey({ extraBots: [KITCHEN] });
		await bothSubscribed(hamkey);
		await say(hamkey, hamkey.ann, "Ask Ben", [call("ask_choice", { ...PASTA, member: "Ben" })], "kitchen");
		await hamkey.pushService.idle();
		expect(hamkey.push.endpoints).toEqual([BEN_PHONE]);
		hamkey.push.sent.length = 0;
		await say(hamkey, hamkey.ann, "Ask anyone", [call("ask_choice", PASTA)], "kitchen");
		await hamkey.pushService.idle();
		expect(hamkey.push.endpoints.sort()).toEqual([ANN_PHONE, BEN_PHONE]);
	});

	it("sends the same generic text every time, with nothing from the Card, the Bot or the thread", async () => {
		hamkey = await startHamkey({ extraBots: [KITCHEN] });
		await bothSubscribed(hamkey);
		await say(hamkey, hamkey.ann, "REPLY-TEXT-HERON", [call("ask_choice", { question: SECRETS[0], options: [SECRETS[1], "Other"] })], "kitchen");
		await hamkey.pushService.idle();
		expect(hamkey.push.sent).toHaveLength(2);
		for (const { payload } of hamkey.push.sent) expect(payload).toEqual({ title: "Hamkey", body: "A Bot needs you", url: "/" });
		expect(GENERIC_PUSH).toEqual({ title: "Hamkey", body: "A Bot needs you", url: "/" });
		for (const secret of SECRETS) expect(JSON.stringify(hamkey.push.sent.map((s) => s.payload))).not.toContain(secret);
	});

	it("sends no push for ordinary replies, in a personal or a shared thread", async () => {
		hamkey = await startHamkey({ extraBots: [KITCHEN] });
		await bothSubscribed(hamkey);
		await say(hamkey, hamkey.ann, "Hello", [fauxAssistantMessage([fauxText("Hi Ann")])]);
		await say(hamkey, hamkey.ben, "Hello kitchen", [fauxAssistantMessage([fauxText("Hi Ben")])], "kitchen");
		await hamkey.pushService.idle();
		expect(hamkey.push.sent).toEqual([]);
	});

	it("sends nothing when a Card is answered, by tap or by typing", async () => {
		hamkey = await startHamkey();
		await bothSubscribed(hamkey);
		for (const answer of [{ action: "choose", option: 0 }, { action: "answer", text: "Neither" }]) {
			const { view } = await say(hamkey, hamkey.ann, `Which ${answer.action}?`, [call("ask_choice", PASTA)]);
			await hamkey.pushService.idle();
			const before = hamkey.push.sent.length;
			const waiting = view.cards.find((c: { status: string }) => c.status === "waiting");
			expect((await hamkey.ann.request(`/api/cards/${waiting.id}/actions`, { method: "POST", body: JSON.stringify(answer) })).status).toBe(200);
			await hamkey.pushService.idle();
			expect(hamkey.push.sent).toHaveLength(before);
		}
	});

	it("sends one push per Card: a rerun of the same Card and a restart send none", async () => {
		hamkey = await startHamkey();
		await bothSubscribed(hamkey);
		await hamkey.cards.create(card("card-1"));
		await hamkey.cards.create(card("card-1"));
		await hamkey.pushService.idle();
		expect(hamkey.push.sent).toHaveLength(1);
		const dir = hamkey.dataDir;
		await hamkey.stop({ keepData: true });
		hamkey = await startHamkey({ dataDir: dir });
		await hamkey.cards.create(card("card-1"));
		await hamkey.pushService.idle();
		expect(hamkey.push.sent).toEqual([]);
		// Subscriptions survive the restart, so a new Card still reaches Ann.
		await hamkey.cards.create(card("card-2"));
		await hamkey.pushService.idle();
		expect(hamkey.push.endpoints).toEqual([ANN_PHONE]);
	});

	it("sends on the next start the push a stopped process never sent", async () => {
		// The push service hangs, so the Card is saved and its push is not finished.
		let release!: () => void;
		const held = new Promise<"ok">((r) => (release = () => r("ok")));
		const first = await startHamkey({ push: { send: () => held } });
		await bothSubscribed(first);
		await first.cards.create(card("card-1", ["ben"]));
		// The data folder as it is now is what a killed process would leave behind.
		const copy = await mkdtemp(join(tmpdir(), "hamkey-copy-"));
		await cp(first.dataDir, copy, { recursive: true });
		release();
		await first.stop();
		hamkey = await startHamkey({ dataDir: copy });
		await hamkey.pushService.idle();
		expect(hamkey.push.endpoints).toEqual([BEN_PHONE]);
	});

	it("drops a subscription the push service says is gone, and keeps one that merely failed", async () => {
		hamkey = await startHamkey();
		for (const name of ["old", "flaky", "fine"]) await register(hamkey.ann, subscription(name));
		hamkey.push.answer = (s) => (s.endpoint.endsWith("/old") ? "gone" : s.endpoint.endsWith("/flaky") ? "failed" : "ok");
		await hamkey.cards.create(card("c1"));
		await hamkey.pushService.idle();
		expect((await hamkey.pushService.subscriptionsFor("ann")).map((s) => s.endpoint.split("/").at(-1))).toEqual(["flaky", "fine"]);
	});

	it("does not let a sender that throws break the Card", async () => {
		hamkey = await startHamkey({
			push: {
				send: async () => {
					throw new Error("network down");
				},
			},
		});
		await register(hamkey.ann, subscription("a"));
		const { view } = await say(hamkey, hamkey.ann, "Which?", [call("ask_choice", PASTA)]);
		await hamkey.pushService.idle();
		expect(view.cards).toHaveLength(1);
		expect(await hamkey.pushService.subscriptionsFor("ann")).toHaveLength(1);
	});
});

describe("badges", () => {
	it("counts, per Bot, the Cards waiting for the requesting Member, as they are made and answered", async () => {
		hamkey = await startHamkey({ extraBots: [KITCHEN] });
		const counts = async (who: Client) => Object.fromEntries((await bots(who)).map((b) => [b.id, b.waiting]));
		expect(await counts(hamkey.ann)).toMatchObject({ "primary-ann": 0, kitchen: 0 });
		await say(hamkey, hamkey.ann, "Which?", [call("ask_choice", PASTA)]);
		await say(hamkey, hamkey.ann, "Ask Ann", [call("ask_choice", { ...PASTA, member: "Ann" })], "kitchen");
		const { view } = await say(hamkey, hamkey.ann, "Ask anyone", [call("ask_choice", PASTA)], "kitchen");
		expect(await counts(hamkey.ann)).toMatchObject({ "primary-ann": 1, kitchen: 2 });
		// Ben sees the shared Card, but neither Ann's private one nor the one addressed to her.
		expect(await counts(hamkey.ben)).toMatchObject({ "primary-ben": 0, kitchen: 1 });
		expect(Object.keys(await counts(hamkey.ben))).not.toContain("primary-ann");
		const shared = view.cards.at(-1);
		await hamkey.ben.request(`/api/cards/${shared.id}/actions`, { method: "POST", body: JSON.stringify({ action: "choose", option: 0 }) });
		expect(await counts(hamkey.ann)).toMatchObject({ kitchen: 1 });
		expect(await counts(hamkey.ben)).toMatchObject({ kitchen: 0 });
	});
});

describe("installing to a home screen", () => {
	it("builds the app with a manifest, icons and a service worker that the server serves with the right content types", async () => {
		const out = await mkdtemp(join(tmpdir(), "hamkey-build-"));
		try {
			// Vitest runs with NODE_ENV=test, which Vite treats as development (no service worker registration).
			const env = process.env.NODE_ENV;
			process.env.NODE_ENV = "production";
			try {
				await build({ configFile: new URL("../vite.config.ts", import.meta.url).pathname, logLevel: "silent", mode: "production", build: { outDir: out, emptyOutDir: true } });
			} finally {
				process.env.NODE_ENV = env;
			}
			hamkey = await startHamkey({ webDir: out });
			const fetchFile = (path: string) => fetch(`http://127.0.0.1:${hamkey!.port}${path}`);

			const html = await (await fetchFile("/")).text();
			expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest"');
			expect(html).toContain('rel="apple-touch-icon"');
			expect(html).toContain('name="apple-mobile-web-app-capable"');

			const manifestResponse = await fetchFile("/manifest.webmanifest");
			expect(manifestResponse.headers.get("content-type")).toMatch(/^application\/(manifest\+json|json)/);
			const manifest = await manifestResponse.json();
			expect(manifest).toMatchObject({ name: "Hamkey", start_url: "/", display: "standalone" });
			expect(manifest.short_name).toBeTruthy();
			expect(manifest.theme_color).toMatch(/^#/);
			expect(manifest.background_color).toMatch(/^#/);
			const icons = manifest.icons as { src: string; sizes: string; type: string; purpose: string }[];
			expect(icons.map((i) => `${i.sizes} ${i.purpose}`).sort()).toEqual(["192x192 any", "512x512 any", "512x512 maskable"]);
			for (const icon of [...icons, { src: "/apple-touch-icon.png" }]) {
				const response = await fetchFile(icon.src);
				expect(response.status, icon.src).toBe(200);
				expect(response.headers.get("content-type")).toBe("image/png");
				expect(Buffer.from(await response.arrayBuffer()).subarray(1, 4).toString()).toBe("PNG");
			}

			const worker = await fetchFile("/sw.js");
			expect(worker.status).toBe(200);
			expect(worker.headers.get("content-type")).toMatch(/javascript/);
			const source = await worker.text();
			expect(source).toContain('addEventListener("push"');
			expect(source).toContain('addEventListener("notificationclick"');
			// The worker caches no app or API data.
			expect(source).not.toMatch(/caches\.|addEventListener\("fetch"/);
			// The app registers it.
			const scripts = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.js)"/g)].map((m) => m[1]!);
			const sources = await Promise.all(scripts.map(async (path) => (await fetchFile(path)).text()));
			expect(sources.some((code) => code.includes("serviceWorker") && code.includes("/sw.js"))).toBe(true);
		} finally {
			await hamkey?.stop();
			hamkey = undefined;
			await rm(out, { recursive: true, force: true });
		}
	}, 90_000);
});
