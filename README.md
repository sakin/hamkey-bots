# Hamkey

A private hub where the two **Members** of a household each have their own **Bots** and share **Household Bots**. Each Member has a **Primary Bot**, and both can use the **Research Bot**, the only Bot with web access. Words in bold are defined in [`GLOSSARY.md`](GLOSSARY.md).

## Prerequisites

- [mise](https://mise.jdx.dev). It installs the pinned Node (24.22.2, see [`mise.toml`](mise.toml)) and `agent-browser`.
- An [OpenRouter](https://openrouter.ai) key, for Bots to answer.
- Optional: an [Exa](https://exa.ai) key (or a Brave Search key), for web research.

## Setup

Run these in the repo root.

```sh
cp mise.local.toml.example mise.local.toml   # git ignores the copy; never commit it
mise trust
mise install
```

Fill in `mise.local.toml`:

| Variable | Needed? | Notes |
| --- | --- | --- |
| `OPENROUTER_API_KEY` | Yes, for answers | Without it Hamkey starts, but Bots cannot answer. |
| `EXA_API_KEY` | For web research | Exa is the default search provider. Without a key the Research Bot cannot search. |
| `HAMKEY_SEARCH_PROVIDER` | No | `exa` (default) or `brave`. Any other value stops the server. |
| `BRAVE_SEARCH_API_KEY` | Only with `brave` | |
| `HAMKEY_DEV_IDENTITY` | For `mise run dev` | A Member id from `members.json`. The example sets `ann`. |
| `HAMKEY_PUSH_SUBJECT` | For phone notifications | A real `mailto:` or `https:` contact. Apple may refuse the placeholder. |
| `HAMKEY_DAILY_LIMIT_USD` | No | **Daily limit** on model spend, default `1`. `0` refuses all model work. |
| `HAMKEY_MODEL` | No | Default `deepseek/deepseek-v4.1-flash`. |
| `HAMKEY_DATA_DIR` | No | Default `./data`. |

### Create the two Members

There is no sign-up screen. Write `data/members.json` yourself, with exactly two Members:

```sh
mkdir -p data
cat > data/members.json <<'EOF'
[
  { "id": "ann", "name": "Ann", "tailscaleLogin": "ann@example.com" },
  { "id": "ben", "name": "Ben", "tailscaleLogin": "ben@example.com" }
]
EOF
```

- `id`: lowercase letters, digits and dashes. `HAMKEY_DEV_IDENTITY` must match one.
- `tailscaleLogin`: the Tailscale account that Member signs in with. Any placeholder works for local development.

## Install

```sh
mise run install   # npm ci, exactly as locked
```

## Start (development)

```sh
mise run dev
```

- Open **http://localhost:5173**. Use `localhost`: the web app does not answer on `127.0.0.1` ([#32](https://github.com/sakin/hamkey-bots/issues/32)). The API server listens on `127.0.0.1:3000`.
- There is no password. You are the Member in `HAMKEY_DEV_IDENTITY`; switch with **Act as (development)** in the header.
- On first start Hamkey creates its database and push keys in `data/` and copies in the **Seeded Bot** (Meal Planner). You should see Primary Bot, Research Bot and Meal Planner.
- Stop with **Ctrl+C**.

If something looks wrong:

- **The page loads but `/api` calls fail (502):** the server stopped at start. Read the error above Vite's output (a missing `data/members.json`, for example), fix it, then stop and start again.
- **`serveStatic: root path ... dist/web is not found`:** harmless in development.
- **A start-up crash ends with a Node version other than 24.22.2:** another Node comes first on your `PATH`. Use a shell where [mise is activated](https://mise.jdx.dev/getting-started.html).
- **Ports 3000 or 5173 are taken:** set `PORT` and `HAMKEY_WEB_PORT` in `.env.local`. In a git worktree, [`bin/worktree-setup`](bin/worktree-setup) does this and copies your local files from the main checkout.

## Test

```sh
mise run test                         # typecheck and tests; no keys needed
mise exec -- npm run test:smoke       # main flow in a headless browser, with a scripted model
```

On a machine new to `agent-browser`, the smoke test first needs a browser: `mise exec -- agent-browser install`.

## Run for real (production build)

1. In `mise.local.toml`, comment out `HAMKEY_DEV_IDENTITY`. The server refuses to start with it set outside development.
2. Build and start:

   ```sh
   mise exec -- npm run build
   mise exec -- npm start        # http://127.0.0.1:3000, Ctrl+C to stop
   ```

In production, opening that address directly shows "Hamkey doesn't recognise this device". Members are identified by the `Tailscale-User-Login` header, which Tailscale Serve adds. Put each Member's real Tailscale login in `members.json`, then:

```sh
tailscale serve --bg 3000
```

Each Member then opens the HTTPS address on their phone. The server listens only on localhost, which is what makes that header trustworthy, so do not expose the port any other way.

**Phones and notifications:** set `HAMKEY_PUSH_SUBJECT`, add Hamkey to the home screen (iPhone: iOS 16.4 or later), and enable notifications from the installed app. Only a waiting **Choice Card** sends a push. Tailscale and push on real phones are covered by the [manual checklist](docs/manual-checklist.md) ([#18](https://github.com/sakin/hamkey-bots/issues/18)), which is still open.

The repo has no service file or process supervisor. The server exits if its conversation store fails, so run it under something that restarts it if it should stay up.

## Data and reset

Everything lives in `data/` (or `HAMKEY_DATA_DIR`), which git ignores: `members.json`, the conversation database `hamkey.sqlite`, Bots in `bots/`, memory, Cards, spend and push keys. Development and production use the same folder. The **Operator** can read all of it.

**Back up** before an upgrade: see step 7 of the [manual checklist](docs/manual-checklist.md). Keep backups outside the repo, because git ignores only `data/`.

**Reset** (stop Hamkey first). This permanently deletes all threads, memory, Bots, spend records and push keys, and keeps only the Members:

```sh
find data -mindepth 1 ! -name members.json -delete
```

### Changed seeds need copying by hand

Each Bot in `seeds/bots` is copied into `data/bots` **once**. A later change to the seed, say after `git pull`, does not reach your copy, and a deleted Seeded Bot does not come back. To take the new version (this overwrites your edits to that Bot):

```sh
cp seeds/bots/meal-planner.json data/bots/meal-planner.json
```

## More

- [`GLOSSARY.md`](GLOSSARY.md): the words Hamkey uses
- [`docs/adr/`](docs/adr/): design decisions
- [`docs/manual-checklist.md`](docs/manual-checklist.md): checks that need real keys, phones and a tailnet ([#18](https://github.com/sakin/hamkey-bots/issues/18))
- [`docs/`](docs/): research, drafts and agent notes
