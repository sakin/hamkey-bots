import { type SearchProvider, searchRequest, unreadable } from "./search-provider.ts";

const line = (value: unknown) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");

/**
 * The Exa Search API (https://exa.ai/docs/reference/search). `contents.highlights` asks for short excerpts to use as
 * snippets; without `contents` a result carries none. Exa's page contents are never asked for.
 */
export const exa: SearchProvider = {
	keyVariable: "EXA_API_KEY",
	async search(query, key, fetch) {
		const body = (await searchRequest(fetch, "https://api.exa.ai/search", {
			method: "POST",
			headers: { "x-api-key": key, "content-type": "application/json", accept: "application/json" },
			body: JSON.stringify({ query, type: "auto", numResults: 10, contents: { highlights: { maxCharacters: 500 } } }),
		})) as { results?: { url?: unknown; title?: unknown; highlights?: unknown }[] };
		if (!Array.isArray(body.results)) throw unreadable();
		return body.results
			.filter((r) => typeof r?.url === "string")
			.map((r) => ({ url: r.url as string, title: line(r.title), snippet: Array.isArray(r.highlights) ? r.highlights.map(line).filter((h) => h !== "").join(" … ") : "" }));
	},
};
