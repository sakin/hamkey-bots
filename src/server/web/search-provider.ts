import { type SearchResult, WebUnavailable } from "./web-access.ts";

/** A web search service (ADR 0015). It only searches: pages are always opened by Hamkey's own `fetchPage`. */
export type SearchProvider = {
	/** The environment variable holding the service's key. */
	keyVariable: string;
	/** Runs one search. Failures throw `WebUnavailable`, whose message never holds the key. */
	search(query: string, key: string, fetch: typeof globalThis.fetch): Promise<SearchResult[]>;
};

export const unreadable = () => new WebUnavailable("The search service sent an answer that could not be read.");

/**
 * Sends one request to a search service and returns its JSON. What goes wrong is told in fixed words: the underlying
 * error is dropped, because it can quote a request header, and with it the key. Redirects are refused, so the key is
 * only ever sent to the address the provider names.
 */
export async function searchRequest(fetch: typeof globalThis.fetch, url: string, init: RequestInit): Promise<object> {
	let response: Response;
	try {
		response = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(10_000) });
	} catch {
		throw new WebUnavailable("The search service could not be reached.");
	}
	if (!response.ok) throw new WebUnavailable(`The search service answered with status ${response.status}.`);
	const body: unknown = await response.json().catch(() => undefined);
	if (typeof body !== "object" || body === null) throw unreadable();
	return body;
}
