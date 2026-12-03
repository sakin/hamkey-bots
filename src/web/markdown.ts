/**
 * Turns a Bot's reply, written in Markdown, into a small tree of things `Markdown.svelte` knows how to draw.
 *
 * A reply may repeat text from the web, so it is hostile input. `marked` is used only to split it into tokens; its HTML
 * renderer is never used and nothing here produces HTML. The tree has no node that loads anything: raw HTML stays as
 * the text the Bot wrote, an image becomes a link the Member may choose to tap, and a link is kept only when its scheme
 * is safe.
 */
import { Lexer, type Token, type Tokens } from "marked";

export type Inline =
	| { type: "text"; text: string }
	| { type: "code"; text: string }
	| { type: "break" }
	| { type: "strong" | "em" | "del"; children: Inline[] }
	/** `note` says where the link really goes, when its words do not. */
	| { type: "link"; href: string; note?: string; children: Inline[] };

export type Block =
	| { type: "paragraph"; children: Inline[] }
	| { type: "heading"; level: number; children: Inline[] }
	| { type: "code"; text: string }
	| { type: "quote"; children: Block[] }
	| { type: "list"; ordered: boolean; start: number; items: Block[][] }
	| { type: "table"; header: Inline[][]; rows: Inline[][][] }
	| { type: "rule" };

/** Deeper nesting than this is shown as written, so a reply made of thousands of `>` cannot exhaust the stack. */
const MAX_DEPTH = 12;
/** A longer reply is shown as written, so a huge one cannot freeze the phone. */
const MAX_LENGTH = 100_000;

const SAFE_SCHEMES = new Set(["http:", "https:", "mailto:"]);

/** The address to link to, or undefined when it is relative, malformed or of any other scheme, such as `javascript:`. */
export function safeHref(raw: string): string | undefined {
	let url: URL;
	try {
		url = new URL(raw.trim());
	} catch {
		return undefined;
	}
	return SAFE_SCHEMES.has(url.protocol) ? url.href : undefined;
}

function link(raw: string, children: Inline[], fallback: string): Inline[] {
	const href = safeHref(raw);
	// An unsafe link keeps its words and loses its address.
	if (href === undefined) return children.length > 0 ? children : [{ type: "text", text: fallback }];
	const words = plain(children);
	const url = new URL(href);
	const where = url.protocol === "mailto:" ? url.pathname : url.host;
	const shown = words === raw || words === href || `mailto:${words}` === href || `http://${words}` === raw;
	return [{ type: "link", href, note: shown ? undefined : where, children: children.length > 0 ? children : [{ type: "text", text: href }] }];
}

const plain = (nodes: Inline[]): string =>
	nodes.map((n) => (n.type === "text" || n.type === "code" ? n.text : n.type === "break" ? "\n" : plain(n.children))).join("");

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** The few character references models write. The result is only ever drawn as text. */
const decode = (text: string) =>
	text.replace(/&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z]+);/gi, (found, name: string) => {
		if (name[0] !== "#") return NAMED[name.toLowerCase()] ?? found;
		const code = name[1]!.toLowerCase() === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
		return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : found;
	});

function inline(tokens: readonly Token[], depth: number): Inline[] {
	return tokens.flatMap((token): Inline[] => {
		if (depth > MAX_DEPTH) return [{ type: "text", text: token.raw }];
		const t = token as Tokens.Generic;
		switch (t.type) {
			case "text":
				return t.tokens ? inline(t.tokens, depth + 1) : [{ type: "text", text: decode(t.text as string) }];
			case "escape":
				return [{ type: "text", text: t.text as string }];
			case "codespan":
				return [{ type: "code", text: t.text as string }];
			case "br":
				return [{ type: "break" }];
			case "strong":
			case "em":
			case "del":
				return [{ type: t.type, children: inline(t.tokens ?? [], depth + 1) }];
			case "link":
				return link((t as Tokens.Link).href, inline(t.tokens ?? [], depth + 1), (t as Tokens.Link).text);
			case "image": {
				// Never loaded: a picture's address could tell a stranger when, and by whom, a reply was read.
				const alt = (t as Tokens.Image).text.trim();
				const label: Inline = { type: "text", text: alt === "" ? "[image]" : `[image: ${alt}]` };
				return link((t as Tokens.Image).href, [label], label.text);
			}
			case "checkbox":
				return [{ type: "text", text: (t as unknown as Tokens.Checkbox).checked ? "☑ " : "☐ " }];
			default:
				// Raw HTML, and anything not listed, is shown exactly as written.
				return [{ type: "text", text: t.raw }];
		}
	});
}

function blocks(tokens: readonly Token[], depth: number): Block[] {
	const found: Block[] = [];
	/** Inline tokens that stand among blocks, as in the items of a list, gathered into one paragraph. */
	let loose: Token[] = [];
	const flush = () => {
		if (loose.length > 0) found.push({ type: "paragraph", children: inline(loose, depth + 1) });
		loose = [];
	};
	for (const token of tokens) {
		const t = token as Tokens.Generic;
		if (t.type === "text" || t.type === "checkbox") {
			loose.push(token);
			continue;
		}
		flush();
		if (depth > MAX_DEPTH) {
			found.push({ type: "paragraph", children: [{ type: "text", text: t.raw }] });
			continue;
		}
		switch (t.type) {
			case "space":
			case "def":
				break;
			case "paragraph":
				found.push({ type: "paragraph", children: inline(t.tokens ?? [], depth + 1) });
				break;
			case "heading":
				found.push({ type: "heading", level: (t as Tokens.Heading).depth, children: inline(t.tokens ?? [], depth + 1) });
				break;
			case "code":
				found.push({ type: "code", text: (t as Tokens.Code).text });
				break;
			case "blockquote":
				found.push({ type: "quote", children: blocks(t.tokens ?? [], depth + 1) });
				break;
			case "list": {
				const list = t as Tokens.List;
				found.push({ type: "list", ordered: list.ordered, start: typeof list.start === "number" ? list.start : 1, items: list.items.map((item) => blocks(item.tokens, depth + 1)) });
				break;
			}
			case "table": {
				const table = t as Tokens.Table;
				const cell = (c: Tokens.TableCell) => inline(c.tokens, depth + 1);
				found.push({ type: "table", header: table.header.map(cell), rows: table.rows.map((row) => row.map(cell)) });
				break;
			}
			case "hr":
				found.push({ type: "rule" });
				break;
			default:
				found.push({ type: "paragraph", children: [{ type: "text", text: t.raw.replace(/\n+$/, "") }] });
		}
	}
	flush();
	return found;
}

export function parseMarkdown(source: string): Block[] {
	const asWritten: Block[] = [{ type: "paragraph", children: [{ type: "text", text: source }] }];
	if (source.length > MAX_LENGTH) return asWritten;
	try {
		// `breaks`: a single new line is a new line, as in any chat.
		return blocks(new Lexer({ gfm: true, breaks: true }).lex(source), 0);
	} catch {
		// Input the splitter cannot handle is still shown, only unformatted.
		return asWritten;
	}
}
