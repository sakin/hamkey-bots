# Post-v1 sharing between Members' Bots (draft)

Status: draft. **Not decided for v1.** v1 has no sharing between Members' Bots (ADR 0012). This note records the direction for after v1 so it is not lost. It is not a spec, and nothing here is built.

## Why it is deferred

The v1 proof is the meal planner, which learns what it needs in the shared thread. Live Asks, Topics and the Exposure List were the only v1 route to another Member's facts. Dropping them keeps v1 small. These ideas come back once v1 is in use.

## Proposal: a private/public flag on Bots

Every Bot gets a flag, private or public. The flag controls who may talk to whom:

- A private Bot is invisible to public Bots and to Common Bots. Nothing outside it can see or reach it.
- A private Bot may ask a public Bot.
- A private Bot may not ask another private Bot.
- A public Bot never asks a private Bot.
- No private facts are passed between Bots. A request can carry a question, never a Member's private memory.

## Proposal: a partner using a public Personal Bot

A Member may let their partner use one of their public Personal Bots. When the partner uses it:

- The partner's chats stay in the partner's own thread, not the owner's.
- The Bot's memory used in those chats is scoped to the partner (Member-scoped memory), not the owner's personal memory.
- The partner's chats never change the Bot's `learned.md`.

## Proposal: a general consult tool

A Bot may get a consult tool that sends a question to another Bot. It should be shaped like the research tool (#10, PR #34):

- Each request runs in a fresh, task-owned conversation, with the tools and instructions set explicitly, so the caller's thread, tools and instructions are not inherited.
- The answer comes back as text and is marked untrusted.
- A consult only reaches Bots the flag allows (see above).

## Open questions

1. **Default visibility.** The owner leans towards public by default, with a few private Bots. This is not decided.
2. **Where a public Bot's facts are saved.** Main option: the Bot's own Bot scope, visible to everyone who can use or consult it. Other options: the owner's personal memory, the household, or the partner's scope when the partner uses the Bot. Not decided.
3. **Changing visibility after creation.** Whether a Member can flip a Bot between private and public after it exists, and what happens to its existing threads and facts when they do. Not decided.
4. **Partner's permissions on a public Personal Bot.** Whether a partner using the Bot is read-only, or may use actions the owner permits. Not decided.

## Not decided for v1

Nothing in this note is part of v1. v1 keeps Personal, Household and Common Bots as they are, with no private/public flag, no partner use of a Personal Bot and no consult tool (ADR 0012).
