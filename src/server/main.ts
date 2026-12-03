import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { Bots, loadBots } from "./bots.ts";
import { CardStore } from "./card-store.ts";
import { createApp, listenLocal } from "./app.ts";
import { openOpenRouterEngine } from "./chat/openrouter.ts";
import { loadConfig } from "./config.ts";
import { seedBots } from "./seed.ts";
import { LearnedNotes } from "./memory/learned-notes.ts";
import { FileMemory } from "./memory/file-memory.ts";
import { loadMembers } from "./members.ts";
import { productionWeb, searchKeyVariable } from "./web/production-web.ts";
import { DailySpend } from "./spend.ts";
import { Threads } from "./threads.ts";
import { Push } from "./push.ts";
import { loadVapid, WebPushSender } from "./web-push-sender.ts";

const config = loadConfig();
if (!process.env.OPENROUTER_API_KEY) console.warn("OPENROUTER_API_KEY is not set: Bots cannot answer until it is.");

const searchKey = searchKeyVariable(config.searchProvider);
if (!process.env[searchKey]) console.warn(`${searchKey} is not set: the Research Bot cannot search the web until it is.`);

await mkdir(config.dataDir, { recursive: true });
const members = await loadMembers(config.dataDir);
for (const id of await seedBots(config.dataDir)) console.log(`Seeded Bot ${id} added to ${join(config.dataDir, "bots")}.`);

const bots = new Bots(await loadBots(config.dataDir, members), members, config.dataDir);
const cards = new CardStore(config.dataDir);
const learned = new LearnedNotes(config.dataDir);
await learned.setAsideShared(bots.commonIds());

// The limit reads the engine's totals and the engine asks the limit before each request, so one is bound late.
let spend: DailySpend | undefined;
const engine = await openOpenRouterEngine({
	gate: () => spend!.refusal(),
	members,
	web: productionWeb(config.searchProvider),
	memory: new FileMemory(config.dataDir),
	cards,
	learned,
	memoryAccess: (binding) => bots.memoryAccess(binding),
	storagePath: join(config.dataDir, "hamkey.sqlite"),
	modelId: config.model.modelId,
	onFailure: (error) => {
		// The conversation store failed and the runtime closed itself. Exit so a supervisor restarts a healthy process.
		console.error("Conversation store failed; exiting.", error);
		process.exit(1);
	},
});
spend = new DailySpend({ dataDir: config.dataDir, limitUsd: config.dailyLimitUsd, total: () => engine.totalSpend() });
// Work the last process left unfinished continues now that the limit it is checked against is in place.
engine.resume();
if (!process.env.HAMKEY_PUSH_SUBJECT) console.warn("HAMKEY_PUSH_SUBJECT is not set: some push services, Apple among them, may refuse pushes sent with the placeholder contact.");
const vapid = await loadVapid(config.dataDir);
const push = new Push({ dataDir: config.dataDir, sender: new WebPushSender(vapid, config.pushSubject), publicKey: vapid.publicKey });
push.watch(cards);
const server = createApp({
	push,
	members,
	spend,
	engine,
	bots,
	cards,
	threads: new Threads(config.dataDir, engine, bots),
	devIdentity: config.devIdentity,
	webDir: config.webDir,
});
const port = await listenLocal(server, config.port);
console.log(`Hamkey listening on http://127.0.0.1:${port}${config.devIdentity ? ` (dev identity: ${config.devIdentity})` : ""}`);
console.log(`Search provider ${config.searchProvider}; default model ${config.model.modelId}; daily spend limit $${config.dailyLimitUsd}, $${(await spend.today()).toFixed(4)} spent today.`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
	process.on(signal, () => {
		server.close();
		void engine.close().finally(() => process.exit(0));
	});
}
