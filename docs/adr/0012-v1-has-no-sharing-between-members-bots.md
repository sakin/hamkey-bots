# v1 has no sharing between Members' Bots

Status: accepted. Supersedes ADR 0003.

A Member's Personal Bots answer only that Member, and no Bot reads another Member's personal memory. Facts reach household memory only when they are said in a Household Bot's shared thread, where both Members can see them, or when a Household Bot saves a plan there, such as the meal planner's weekly plan. v1 has no Asks, Topics, Exposure List, approval of facts or Ask log.

The v1 proof is the meal planner, and it can learn what it needs by asking both Members in the shared thread. That was the only v1 use of live Asks between Bots, so the restricted-turn design in ADR 0003 is not needed for v1. Dropping it also drops the sharing machinery built around it: Topics, the Exposure List, approval Cards and the Ask log.

Consequences:

- Dietary needs and evening availability that the meal planner learns are visible to both Members, because they are said in the shared thread. A Member who wants something kept private does not say it to the planner.
- Personal Bots have no "share to household" step in v1. Anything a Personal Bot learns stays in that Member's personal memory.
- The Choice Card is kept and is the only Card in v1. A Member answers it by picking an option or writing their own answer on the Card. Only answering on the Card resolves it; an ordinary thread message does not. A waiting Choice Card is what sends a push.
- The meal planner asks evening availability as a Choice Card, so that question can send a push. Dietary needs are asked in free text in the shared thread and do not push.
- The Operator's ability to read data on the server is stated in a Privacy note reachable from the Bot list, not on an Exposure List screen.
- Bots still get only the tools and scopes bound to them (ADR 0002).
- Sharing between Members' Bots is post-v1. The options are in `docs/drafts/post-v1-sharing.md` and are not decided.
