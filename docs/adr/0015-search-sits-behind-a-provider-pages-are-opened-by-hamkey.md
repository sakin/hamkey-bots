# Search sits behind a provider; Hamkey opens pages itself

Research searches with Exa by default. `HAMKEY_SEARCH_PROVIDER` chooses the provider (`exa` or `brave`), and an unknown value stops the server at start. A provider is one module in `src/server/web/` that turns a query into results, listed in `production-web.ts`. `WebAccess` stays the only way to the web (ADR 0004), so the Research Bot and its tools do not know which provider answered.

A provider only searches. Every page is opened by Hamkey's own `fetchPage`, with its address checks, even where the service can return page contents, as Exa can: switching providers then never changes how pages are fetched or which addresses are refused. Exa is asked for short highlights only, which become the snippets.

Search requests are billed by the provider and are not counted against the daily spend limit (ADR 0007), which covers model calls.
