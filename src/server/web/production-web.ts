import { brave } from "./brave.ts";
import { exa } from "./exa.ts";
import { fetchPage } from "./fetch-page.ts";
import type { SearchProvider } from "./search-provider.ts";
import { type WebAccess, WebUnavailable } from "./web-access.ts";

/** The search providers the Operator can choose between with HAMKEY_SEARCH_PROVIDER. A new one is added here. */
const PROVIDERS = { exa, brave } satisfies Record<string, SearchProvider>;

export type SearchProviderName = keyof typeof PROVIDERS;

export const DEFAULT_SEARCH_PROVIDER: SearchProviderName = "exa";

/** Reads the setting; unset or empty means the default, and an unknown name is refused. */
export function searchProviderName(raw: string | undefined): SearchProviderName {
	const name = raw?.trim() || DEFAULT_SEARCH_PROVIDER;
	if (!Object.hasOwn(PROVIDERS, name)) {
		throw new Error(`HAMKEY_SEARCH_PROVIDER must be one of ${Object.keys(PROVIDERS).join(", ")}; got "${raw}".`);
	}
	return name as SearchProviderName;
}

/** The variable that must hold the key for the named provider. */
export const searchKeyVariable = (name: SearchProviderName): string => PROVIDERS[name].keyVariable;

/** The real web: searches with the named provider and opens pages with `fetchPage`, whichever the provider. */
export function productionWeb(name: SearchProviderName, env: NodeJS.ProcessEnv = process.env, fetch: typeof globalThis.fetch = globalThis.fetch): WebAccess {
	const provider: SearchProvider = PROVIDERS[name];
	const key = env[provider.keyVariable];
	return {
		async search(query) {
			if (!key) throw new WebUnavailable("Web search is not set up on this server.");
			return provider.search(query, key, fetch);
		},
		open: (url) => fetchPage(url),
	};
}
