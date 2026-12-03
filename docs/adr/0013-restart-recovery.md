# A killed server resumes its work, repeats nothing that is not safe to repeat, and loses no Card answer

Status: accepted.

On start the server calls Pi Durable's `harness.resume()`, once the daily limit is wired up, so a model request, a tool call or a research conversation that a dead process left unfinished continues from its last checkpoint with no request needed to wake it.

A tool declares `replay: "safe"` only when running it again cannot repeat a side effect. Any other tool is not run again: Pi Durable tells the model the call "was interrupted and may have partially run".

- Safe: `memory_search` (reads), `memory_forget` (same id, same end state), `learned_update` (writes the same whole notes), `web_search` and `web_open` (read only; the remembered links ignore duplicates), `ask_choice` (the Card id comes from the call, so a rerun finds the same Card), `research` (the research conversation is owned by the call and found again, and its request has one request id).
- Not safe: `memory_save`. Each run adds a Fact with a new id, so a rerun would save it twice. After a crash the model can check with `memory_search`.

"Writes the same whole notes" has one gap: a rerun of `learned_update` can roll notes back. A set of learned notes is written from one thread only, but Pi Durable runs the tool calls of one model response in parallel. If a response holds two `learned_update` calls and the server dies after the second has written but before the first's result is committed, the rerun of the first replaces the newer notes with the older ones. We accept this: it needs both, the Bot may rewrite its notes again at any time, and no Fact is involved.

Pi Durable parks a task that crashes have cut off `settings.restartLimit` times in a row. The thread that task belongs to, or whose research it is part of, is shown to its Members as stopped, with a Retry button. `POST /api/bots/:bot/retry` is behind the same ownership check as messages and runs `harness.retryTask()`.

A message resent after a dropped connection carries the same request id, which the server prefixes with the Member's id, and Pi Durable returns the existing submission instead of making a second one, also across a restart.

## Card answers

An answer on a Card changes two stores: the Card in `cards.json` and the conversation in Pi Durable. Nothing can write both at once. The Card is written first, in one write that records the answer and marks it undelivered, so two answers cannot both win. The server then submits the answer to the conversation with the request id `card:<card id>` and removes the mark. A mark left by a failure is retried with growing pauses, and one left by a killed process is delivered on the next start. Pi Durable's request id makes every attempt after the first that arrived return the same submission, so the Bot hears an answer once.

While an answer is undelivered the Member sees the Card answered, with a note that the Bot does not have it yet. The tap itself answers 202 rather than 200, and the Card cannot be answered again.
