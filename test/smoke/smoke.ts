/**
 * Browser smoke test of the main flow. It is a script, not part of `vitest run`, so the normal suite stays fast and needs
 * no browser. Run it with `npm run test:smoke`. It builds the web app, starts a real Hamkey server in this process on a
 * random port (faux model, temporary data folder, development identity, the built app served from `dist/web`), and drives
 * a phone-sized browser through `agent-browser`: see the Bots, talk to the Primary Bot, see a hostile Markdown reply drawn safely, ask the Meal Planner in its
 * shared thread, answer the Choice Card it posts, and open the Privacy note. It exits non-zero on any failure, and always
 * closes its own browser session and stops its server.
 */
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { startHamkey } from "../harness.ts";
import { call } from "../say.ts";
import { reply } from "../scenario.ts";

const run = promisify(execFile);
const ROOT = new URL("../..", import.meta.url).pathname;
const REPLY = "Hello Ann, I am your Primary Bot and I am running on a scripted model.";
const QUESTION = "Ann, which evenings are you free?";
const ASKED = "Ann, pick your evenings on the card.";
const THANKS = "Thanks, Ann. Planning around Tuesday and Thursday.";
/** A reply as a model writes it, with what a page on the web might try to slip into it. `.invalid` never resolves. */
const MARKDOWN = [
	"## Risotto",
	"**Rice** and *stock*",
	"- stir\n- taste",
	"| Day | Dinner |\n|---|---|\n| Tue | curry |",
	'<img src="https://tracker.invalid/raw.png" onerror="window.pwned=1"><script>window.pwned=2</script>',
	"![chart](https://tracker.invalid/md.png) [tap](javascript:window.pwned=3) [bank.invalid](https://evil.invalid/x)",
].join("\n\n");

/** The CLI is pinned by mise; use it from the PATH when mise has put it there, otherwise through `mise exec`. */
const cli = (() => {
	try {
		execFileSync("agent-browser", ["--version"], { stdio: "ignore" });
		return { cmd: "agent-browser", prefix: [] as string[] };
	} catch {
		return { cmd: "mise", prefix: ["exec", "--", "agent-browser"] };
	}
})();
const session = (await run(cli.cmd, [...cli.prefix, "session", "id", "--scope", "worktree", "--prefix", "smoke"], { cwd: ROOT })).stdout.trim();

/** One agent-browser command in this script's own session; resolves with its output. */
async function browser(...args: string[]): Promise<string> {
	const { stdout } = await run(cli.cmd, [...cli.prefix, "--session", session, ...args], { cwd: ROOT, timeout: 60_000 });
	return stdout;
}
const ok = (what: string) => console.log(`ok   ${what}`);
async function expectText(text: string, what: string) {
	await browser("wait", "--text", text);
	ok(what);
}
/** Waits until the expression is true in the page. */
async function expectPage(expression: string, what: string) {
	await browser("wait", "--fn", expression);
	ok(what);
}
const click = (name: string) => browser("find", "role", "button", "click", "--name", name);
async function send(text: string) {
	await browser("find", "label", "Message", "fill", text);
	await click("Send");
}

let hamkey: Awaited<ReturnType<typeof startHamkey>> | undefined;
try {
	console.log("Building the web app...");
	execFileSync("npm", ["run", "build"], { cwd: ROOT, stdio: "ignore" });
	// Development identity: the browser needs no Tailscale header and acts as Ann.
	hamkey = await startHamkey({ devIdentity: "ann", webDir: `${ROOT}dist/web` });
	const h = hamkey;

	await browser("set", "viewport", "390", "800");
	await browser("open", `http://127.0.0.1:${h.port}/`);
	for (const name of ["Primary Bot", "Research Bot", "Meal Planner"]) await expectText(name, `the Bot list has ${name}`);

	h.faux.setResponses([reply(REPLY)]);
	await send("Hello there");
	await expectText(REPLY, "the Primary Bot's scripted reply appears");

	h.faux.setResponses([reply(MARKDOWN)]);
	await send("A recipe please");
	const bubble = `[...document.querySelectorAll("main h2")].find((h) => h.innerText === "Risotto")?.parentElement`;
	await expectPage(`(() => { const b = ${bubble}; return b && b.querySelector("strong") && b.querySelector("em") && b.querySelectorAll("li").length === 2 && b.querySelector("td") && !b.innerText.includes("**") })()`, "Markdown is drawn, not shown raw");
	await expectPage(`(() => { const b = ${bubble}; return b.innerText.includes("<script>window.pwned=2</script>") && !b.querySelector("img, script, iframe") && window.pwned === undefined })()`, "raw HTML and scripts stay text");
	await expectPage(`[...${bubble}.querySelectorAll("a")].map((a) => a.getAttribute("href")).join() === "https://tracker.invalid/md.png,https://evil.invalid/x"`, "only safe links are kept");
	await expectPage(`performance.getEntriesByType("resource").every((e) => !e.name.includes(".invalid"))`, "nothing remote is loaded");
	await expectPage(`document.documentElement.scrollWidth <= window.innerWidth`, "no sideways scroll at phone width");

	h.faux.setResponses([call("ask_choice", { question: QUESTION, options: ["Tue and Thu", "Weekends only"], member: "Ann" }), reply(ASKED)]);
	// The button's name includes its kind, "shared".
	await click("Meal Planner shared");
	await expectPage(`document.querySelector("h1").innerText.includes("Shared")`, "the Meal Planner is marked as shared");
	await send("Plan next week please");
	await expectText(QUESTION, "the Choice Card appears");
	await expectText("1 waiting", "a badge shows the waiting Card");

	h.faux.setResponses([reply(THANKS)]);
	await click("Tue and Thu");
	await expectText("Ann chose: Tue and Thu", "tapping an option answers the Card");
	await expectText(THANKS, "the Meal Planner hears the answer");
	await expectPage(`!document.body.innerText.includes("1 waiting")`, "the badge clears");

	await click("Privacy");
	await expectText("The Operator can read data on the server", "the Privacy note opens from the Bot list");
	console.log("Smoke test passed.");
} catch (error) {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
} finally {
	await browser("close").catch(() => {});
	await hamkey?.stop().catch(() => {});
	process.exit();
}
