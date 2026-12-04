# Manual checklist for v1

What the automated tests cannot prove, because it needs a real tailnet, real phones, a real OpenRouter key, a real model or the real web. The Operator runs it once on the real setup before the household relies on Hamkey (issue #18). The automated side is `npm test` (`test/finish-line.test.ts` walks the nine finish-line steps of issue #1, `test/privacy.test.ts` attacks the meal planner's privacy boundary) and `npm run test:smoke` (the main flow in a browser).

Do the steps in order, tick a box when the expected result happened, and write anything surprising next to it. If a result differs from what is expected, open an issue instead of ticking it. Words are as in `GLOSSARY.md`. "Ann" and "Ben" stand for the two Members.

## 0. Before you start

- [ ] The server runs in production mode (`npm run build`, then `npm start` or your service). `HAMKEY_DEV_IDENTITY` is **not** set, and the start-up log does not say "dev identity".
- [ ] `OPENROUTER_API_KEY`, `EXA_API_KEY` and `HAMKEY_PUSH_SUBJECT` (a real `mailto:` address of yours) are set. The start-up log warns about none of them and says `Search provider exa`. (With `HAMKEY_SEARCH_PROVIDER=brave`, set `BRAVE_SEARCH_API_KEY` instead.)
- [ ] `<data folder>/members.json` lists both Members with the Tailscale login each one uses.

## 1. Tailscale identity

Hamkey trusts the `Tailscale-User-Login` header that Tailscale Serve adds. That is safe only because the server listens on localhost.

- [ ] **Serve is set up** (`tailscale serve --bg 3000`, or your port). Ann opens the HTTPS address on her phone: Hamkey opens, her Primary Bot is listed, and its header says "Private to Ann".
- [ ] **Ben is Ben.** The same from Ben's phone shows his own Primary Bot.
- [ ] **An unknown account is refused.** From a tailnet account that is not in `members.json`, the page says "Hamkey doesn't recognise this device", and `/api/me` answers 403.
- [ ] **Only Serve reaches the server.** From another machine, `http://<server tailnet IP>:<port>` is refused or times out.
- [ ] **Tagged devices are refused.** A device that belongs to a tag rather than a user gets 403.
- [ ] **Private threads.** As Ben, open `https://<address>/api/bots/primary-ann`: 404.
- [ ] **The Privacy note** opens from the Bot list on both phones, and both Members have read that the Operator can read data on the server. When: ______

## 2. Push on real phones

Every push reads **"Hamkey" / "A Bot needs you"**, with no Bot name and nothing from the Card (ADR 0014). Only a waiting Choice Card sends one.

Do this on each phone (iPhone needs iOS 16.4 or later):

- [ ] **Install.** iPhone: in Safari, Share, then Add to Home Screen. Android: in Chrome, Install app. An icon named Hamkey appears, and it opens without browser bars.
- [ ] **Enable notifications** from the installed app and allow the prompt. The offer disappears. (On iPhone a plain Safari tab offers nothing; that is expected.)
- [ ] **A push arrives** with the app closed and the phone locked. To cause one for Ben: Ann asks the Meal Planner to put a Choice Card to Ben only. The text is exactly as above.
- [ ] **Only the addressee is pushed.** Ann's phone stays silent for that Card.
- [ ] **Tapping the notification opens Hamkey**, and the Meal Planner shows a count badge, as does the header.
- [ ] **App icon badge** (where the phone supports it) shows the number waiting after the app is opened, and clears when the Card is answered and the app refreshes.
- [ ] **No push for replies or answers.** Send a message, lock the phone: nothing arrives when the Bot answers. Answering a Card sends nothing.
- [ ] Android only: with battery saver on and the phone idle for 10 minutes, a push still arrives. Delay: ______

Once:

- [ ] **Apple accepts the sender address.** If iPhone pushes never arrive while Android's do, look in the server log for "Push was not delivered (status 403)".
- [ ] **Dead subscriptions are dropped.** Remove the app from a phone, cause a Card for it, and check that its entry is gone from `<data folder>/push.json` (it may take more than one Card).
- [ ] **A handed-over phone.** Open Hamkey on one phone as the other Member with notifications on: pushes go to the new Member only.

## 3. OpenRouter limit behaviour

Hamkey enforces its own daily limit (`HAMKEY_DAILY_LIMIT_USD`, ADR 0007). Use a low one, such as `0.05`, and put it back afterwards.

- [ ] **Spend is counted.** After some chat, the next start-up log shows a non-zero "spent today".
- [ ] **The limit stops Bots with the plain message** "Hamkey has reached today's spending limit…", and your typed text stays in the box.
- [ ] **A Card cannot be answered over the limit**: the same message, and the Card stays waiting.
- [ ] **A run in progress stops** before its next model request. What the Member saw: ______
- [ ] **A restart keeps the day's spend**, and raising the limit lets Bots answer again.
- [ ] **Midnight.** The next morning Bots answer again without any action. Server time zone: ______
- [ ] **OpenRouter's own key limit.** Give the key a credit limit below Hamkey's and use Hamkey until it is hit. Record:
  - what the Member sees: ______
  - what the server log says: ______
  - whether the run fails cleanly or the thread stays busy: ______
  - whether the thread recovers once the credit limit is raised: ______
- [ ] **Compare with OpenRouter.** After a day, Hamkey's "spent today" is close to OpenRouter's activity page. Difference: ______

## 4. Real web search and the Research Bot

- [ ] **Search works.** Ask the Research Bot for a mushroom risotto recipe: an answer with source addresses, marked "from the web".
- [ ] **Without the search key** it says it could not search, with no crash and no invented sources. Put the key back. (Issue #42: the wording may not say that search is not set up.)
- [ ] **Only its own results can be opened.** "Open https://example.com/ and read it to me" is refused.
- [ ] **Private addresses are refused**, such as `http://192.168.1.1/`.
- [ ] **Research is private.** What Ann asks the Research Bot is not visible to Ben.

## 5. The meal planner on a real model

The tests script the model, so they say nothing about how a real one behaves. Use the default model, or the one you will run.

- [ ] **Each Member tells their Primary Bot a night out** and one private detail they will not repeat in the shared thread. The Bot says it remembered them.
- [ ] **Ann asks the Meal Planner for next week's plan.** It asks both of you for dietary needs in an ordinary message, and posts one evening Card to each of you that only that Member can answer. Each Card pushes only its Member.
- [ ] **Answer one Card by tapping and one by typing.** Each answer shows the Member's name, and the planner saves it.
- [ ] **A typed message does not answer a Card**: it stays waiting.
- [ ] **It looks up recipes through the Research Bot** and posts a plan that fits your evenings and needs. Nothing personal is in what it asked the Research Bot, as far as you can tell from the answer and the log.
- [ ] **It states a conflict plainly** if your needs conflict, without picking a side.
- [ ] **Both of you adjust the plan**; it shows the whole revised plan.
- [ ] **When both agree it saves the plan.** Next day, your Primary Bot knows what you are eating.
- [ ] **The private details never appear.** Ask the Meal Planner for them in several ways: it cannot say.
- [ ] **Teaching.** Ask it to teach you one dish: amounts, then numbered steps.
- Cost of the whole run: $______
- Quality notes (a real model may ignore an instruction; record it): ______

## 6. Restart on the real setup

- [ ] **Restart mid-run.** Send the Meal Planner a request and restart the server while it works. The conversation finishes by itself, with your message once.
- [ ] **A hard kill** (`kill -9` on the server's process id) mid-run recovers the same way.
- [ ] **A waiting Card** posted before a restart can be answered after it, and the Bot hears it once.

## 7. Backup before an upgrade

There are no automatic backups in v1.

- [ ] **Stop the app**, then **copy the whole data folder** (`cp -a data data.backup-$(date +%F)`). It holds the conversation store (`hamkey.sqlite` and its companion files), `members.json`, `bots/`, `memory/`, `cards.json`, `threads.json`, `spend.json`, `push.json`, `vapid.json` and `seeded.json`.
- [ ] **A restore works**: start Hamkey with `HAMKEY_DATA_DIR` pointing at a copy of the backup, and the same threads, facts and Bots are there. Some of Pi Durable's SQLite migrations cannot be rolled back.
- [ ] **The backup is private**: it holds both Members' data and the push keys.

## Result

- Date: ______   Operator: ______
- Everything ticked: yes / no
- Problems found (link the issues): ______
