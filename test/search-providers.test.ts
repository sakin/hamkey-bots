import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/server/config.ts";
import { productionWeb, searchKeyVariable, type SearchProviderName } from "../src/server/web/production-web.ts";
import { WebUnavailable } from "../src/server/web/web-access.ts";

const KEY = "key-that-must-stay-secret";

type Sent = { url: string; init: RequestInit };

/** A search service that records each request and answers as scripted; nothing reaches the network. */
function service(answer: () => Response) {
	const sent: Sent[] = [];
	const fetch = (async (url: string, init: RequestInit) => {
		sent.push({ url, init });
		return answer();
	}) as unknown as typeof globalThis.fetch;
	return { sent, fetch };
}

const web = (name: SearchProviderName, fetch: typeof globalThis.fetch, key = KEY) => productionWeb(name, { [searchKeyVariable(name)]: key }, fetch);

describe("choosing the search provider", () => {
	it("is Exa unless the setting says otherwise", () => {
		expect(loadConfig({}).searchProvider).toBe("exa");
		expect(loadConfig({ HAMKEY_SEARCH_PROVIDER: "" }).searchProvider).toBe("exa");
		expect(loadConfig({ HAMKEY_SEARCH_PROVIDER: "brave" }).searchProvider).toBe("brave");
	});

	it.each(["bing", "Exa", "toString"])("refuses the unknown value %s at start", (value) => {
		expect(() => loadConfig({ HAMKEY_SEARCH_PROVIDER: value })).toThrow(`HAMKEY_SEARCH_PROVIDER must be one of exa, brave; got "${value}".`);
	});
});

describe.each(["exa", "brave"] as const)("searching with %s", (name) => {
	const failure = async (search: Promise<unknown>) => {
		const error = await search.then(() => undefined, (e: unknown) => e);
		expect(error).toBeInstanceOf(WebUnavailable);
		expect((error as Error).message).not.toContain(KEY);
		expect((error as Error).cause).toBeUndefined();
		return (error as Error).message;
	};

	it("says search is not set up without a key, and sends nothing", async () => {
		const s = service(() => Response.json({}));
		expect(await failure(web(name, s.fetch, "").search("tea"))).toBe("Web search is not set up on this server.");
		expect(s.sent).toEqual([]);
	});

	it.each([401, 402, 429, 500])("reports status %i without the key or the service's own words", async (status) => {
		const s = service(() => new Response(`bad key ${KEY}`, { status }));
		expect(await failure(web(name, s.fetch).search("tea"))).toBe(`The search service answered with status ${status}.`);
	});

	it("drops the underlying error when the service cannot be reached", async () => {
		const s = service(() => {
			throw new TypeError(`invalid header value ${KEY}`);
		});
		expect(await failure(web(name, s.fetch).search("tea"))).toBe("The search service could not be reached.");
	});

	it("says so when the answer is not JSON", async () => {
		const s = service(() => new Response("<html>"));
		expect(await failure(web(name, s.fetch).search("tea"))).toMatch(/could not be read/);
	});

	it("refuses redirects, so the key goes nowhere else", async () => {
		const s = service(() => Response.json({ results: [] }));
		await web(name, s.fetch).search("tea");
		expect(s.sent[0]!.init.redirect).toBe("error");
	});
});

describe("Exa", () => {
	it("asks for ten results with highlights and no page text, and makes the highlights the snippet", async () => {
		const s = service(() =>
			Response.json({
				results: [
					{ title: "Best\n teas", url: "https://example.com/tea", highlights: ["Green  tea\nis good.", "So is black."], text: "never used" },
					{ title: null, url: "https://example.com/bare" },
					{ title: "no address" },
				],
			}),
		);
		expect(await web("exa", s.fetch).search("tea")).toEqual([
			{ url: "https://example.com/tea", title: "Best teas", snippet: "Green tea is good. … So is black." },
			{ url: "https://example.com/bare", title: "", snippet: "" },
		]);
		const { url, init } = s.sent[0]!;
		expect(url).toBe("https://api.exa.ai/search");
		expect(init.method).toBe("POST");
		expect((init.headers as Record<string, string>)["x-api-key"]).toBe(KEY);
		expect(JSON.parse(init.body as string)).toEqual({ query: "tea", type: "auto", numResults: 10, contents: { highlights: { maxCharacters: 500 } } });
	});

	it("says so when the answer holds no list of results", async () => {
		const s = service(() => Response.json({ error: "?" }));
		await expect(web("exa", s.fetch).search("tea")).rejects.toThrow(/could not be read/);
	});
});

describe("Brave", () => {
	it("sends the query and reads the HTML titles and descriptions as text", async () => {
		const s = service(() => Response.json({ web: { results: [{ url: "https://example.com/", title: "A &amp; B", description: "<strong>tea</strong> time" }] } }));
		expect(await web("brave", s.fetch).search("tea & cake")).toEqual([{ url: "https://example.com/", title: "A & B", snippet: "tea time" }]);
		expect(s.sent[0]!.url).toBe("https://api.search.brave.com/res/v1/web/search?q=tea+%26+cake");
		expect((s.sent[0]!.init.headers as Record<string, string>)["x-subscription-token"]).toBe(KEY);
	});
});
