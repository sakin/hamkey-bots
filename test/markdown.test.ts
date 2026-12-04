import { describe, expect, it } from "vitest";
import { type Block, type Inline, parseMarkdown, safeHref } from "../src/web/markdown.ts";

/** What the app draws from a Bot's reply. The browser smoke test checks the same hostile input against the real page. */

const words = (nodes: Inline[]): string => nodes.map((n) => (n.type === "text" || n.type === "code" ? n.text : n.type === "break" ? "\n" : words(n.children))).join("");

/** Every node in the tree, blocks and inline alike. */
function all(value: unknown): { type: string; href?: string; text?: string; note?: string }[] {
	if (Array.isArray(value)) return value.flatMap(all);
	if (value === null || typeof value !== "object") return [];
	const node = value as Record<string, unknown>;
	return [...(typeof node.type === "string" ? [node as never] : []), ...Object.values(node).flatMap(all)];
}
const links = (source: string) => all(parseMarkdown(source)).filter((n) => n.type === "link");
const texts = (source: string) => all(parseMarkdown(source)).filter((n) => n.type === "text" || n.type === "code").map((n) => n.text).join("");

describe("Markdown in a Bot's reply", () => {
	it("becomes headings, emphasis, lists, tables and code instead of showing the marks", () => {
		const parsed = parseMarkdown("## Week\n\n**Mon**: *risotto*\n\n- rice\n- stock\n\n1. stir\n\n| Day | Dinner |\n|---|---|\n| Tue | curry |\n\n```\n2 cups\n```\n\n> note\n\n---");
		expect(parsed.map((b) => b.type)).toEqual(["heading", "paragraph", "list", "list", "table", "code", "quote", "rule"]);
		expect(texts("## Week\n\n**Mon**: *risotto*")).toBe("WeekMon: risotto");
	});

	it("keeps single new lines", () => {
		const [first] = parseMarkdown("one\ntwo") as Extract<Block, { type: "paragraph" }>[];
		expect(words(first!.children)).toBe("one\ntwo");
	});

	it("shows raw HTML and scripts as the text they are", () => {
		const hostile = '<script>alert(1)</script>\n\nhello <img src=x onerror="alert(2)"> <a href="javascript:alert(3)">x</a>\n\n<iframe src="https://evil.example"></iframe>';
		expect(links(hostile)).toEqual([]);
		for (const piece of ["<script>alert(1)</script>", '<img src=x onerror="alert(2)">', '<a href="javascript:alert(3)">', "<iframe"]) expect(texts(hostile)).toContain(piece);
		expect(new Set(all(parseMarkdown(hostile)).map((n) => n.type))).toEqual(new Set(["paragraph", "text"]));
	});

	it("never makes anything that loads: an image becomes a link to tap, or only its words", () => {
		const [remote] = links("![chart](https://evil.example/p.png?who=ann)");
		expect(remote).toMatchObject({ href: "https://evil.example/p.png?who=ann", note: "evil.example" });
		expect(texts("![chart](https://evil.example/p.png)")).toBe("[image: chart]");
		for (const source of ["![x](data:image/svg+xml;base64,AAAA)", "![x](/api/me)", "![x][r]\n\n[r]: javascript:alert(1)"]) expect(links(source)).toEqual([]);
		expect(all(parseMarkdown("![a](https://evil.example/a.png)")).some((n) => n.type === "image")).toBe(false);
	});

	it("links only to http, https and mailto", () => {
		for (const bad of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", " javascript:alert(1)", "java\tscript:alert(1)", "data:text/html,x", "vbscript:x", "file:///etc/passwd", "/api/cards", "//evil.example", "#top", "not a url"]) {
			expect(safeHref(bad), bad).toBeUndefined();
		}
		for (const source of ["[a](javascript:alert(1))", "[a](JAVASCRIPT:alert(1))", "[a](javascript&#58;alert(1))", "[a](&#106;avascript:alert(1))", "<javascript:alert(1)>", "[a](data:text/html;base64,AAAA)", "[a][r]\n\n[r]: vbscript:x"]) {
			expect(links(source).filter((l) => !/^(https?|mailto):/.test(l.href!)), source).toEqual([]);
		}
		expect(texts("[the words](javascript:alert(1))")).toBe("the words");
		expect(links("see https://recipes.example/a and <ann@example.com>").map((l) => l.href)).toEqual(["https://recipes.example/a", "mailto:ann@example.com"]);
	});

	it("says where a link goes when its words say something else", () => {
		expect(links("[https://bank.example](https://evil.example/x)")[0]!.note).toBe("evil.example");
		expect(links("[bank.example](https://bank.example@evil.example/)")[0]!.note).toBe("evil.example");
		expect(links("https://recipes.example/a")[0]!.note).toBeUndefined();
		expect(links("www.recipes.example")[0]!.note).toBeUndefined();
	});

	it("survives input built to break it", () => {
		for (const source of [">".repeat(20_000) + " deep", "- ".repeat(5_000) + "x", "[".repeat(20_000), "*a ".repeat(10_000), "| a |\n|---|\n".repeat(2_000), "x".repeat(200_000), "&#99999999; &#x110000; &unknown;"]) {
			const started = Date.now();
			expect(parseMarkdown(source).length).toBeGreaterThan(0);
			expect(Date.now() - started).toBeLessThan(5_000);
		}
	});

	it("leaves no HTML-inserting escape hatch in the component", async () => {
		const { readFile } = await import("node:fs/promises");
		for (const file of ["Markdown.svelte", "App.svelte"]) {
			const source = (await readFile(new URL(`../src/web/${file}`, import.meta.url), "utf8")).replace(/<!--[\s\S]*?-->/g, "");
			expect(source, file).not.toMatch(/\{@html|innerHTML/);
		}
	});
});
