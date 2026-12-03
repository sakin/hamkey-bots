import { htmlToText } from "./html-text.ts";
import { type SearchProvider, searchRequest } from "./search-provider.ts";

/** The Brave Search API. Its titles and descriptions are HTML. */
export const brave: SearchProvider = {
	keyVariable: "BRAVE_SEARCH_API_KEY",
	async search(query, key, fetch) {
		const body = (await searchRequest(fetch, `https://api.search.brave.com/res/v1/web/search?${new URLSearchParams({ q: query })}`, {
			headers: { "x-subscription-token": key, accept: "application/json" },
		})) as { web?: { results?: { url?: unknown; title?: unknown; description?: unknown }[] } };
		return (body.web?.results ?? [])
			.filter((r) => typeof r.url === "string")
			.map((r) => ({ url: r.url as string, title: htmlToText(String(r.title ?? "")).text, snippet: htmlToText(String(r.description ?? "")).text }));
	},
};
