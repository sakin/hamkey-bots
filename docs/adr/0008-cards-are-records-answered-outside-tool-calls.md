# Cards are records, answered outside tool calls

Status: accepted. Narrowed to Choice Cards, the only Card in v1 (ADR 0012).

A Bot asks for a Choice Card through the `ask_choice` tool. The tool validates the request against a fixed catalog, stores a waiting Card in `<dataDir>/cards.json`, and returns at once. A Member's answer arrives later as `POST /api/cards/:id/actions`, which the server checks (the Card exists, the Member is an addressee, it is still waiting, the action and its value fit the Card) and applies itself. An answer is then delivered to the conversation as a `hamkey.card-action` input, using the documented `entry` input, so the Bot hears it as a new input and the thread shows it labelled with the answering Member's name.

Nothing waits inside a tool call, so `beforeTool` is not used to hold for an answer and nothing needs to survive a restart mid-call: the Card is a record on disk. ADR 0013 says how an answer gets from the Card to the conversation without being lost. A Bot has no tool that answers a Card, so text such as "Ann chose Pasta" in a Bot's reply, or a Member's ordinary message, cannot count as an answer; only a tap or typed answer on the Card itself, from an addressee, can. An ignored Card stays waiting and changes nothing.

Cards live in a Hamkey file store, not in Pi documents, because they are addressed to Members across threads, and a Card must be checked against its Member and its thread before it is answered. A conversation's own documents cannot answer "which Cards may this Member answer", so the file sits beside the other Hamkey file stores. Cards in a thread are matched by thread id, and each Member sees only the Cards they may answer.

A Card is addressed either to both Members of a shared thread or to one of them. A personal thread's Card is addressed to its Member alone. A Card in a shared thread addressed to one Member is invisible to the other, and only that Member's answer resolves it.

The Member may answer a Choice Card by tapping an option or by writing their own answer. A typed answer is plain text on one line, at most 300 characters, and is refused otherwise. The server, not the Bot, decides which of these is valid.
