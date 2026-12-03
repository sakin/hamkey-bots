# Hamkey

A private hub where the two people in a household each have their own bots and share household bots.

## Language

### People

**Member**:
One of the two people who use Hamkey.
_Avoid_: User, you, partner

**Operator**:
The Member who runs and maintains the server. This is a role, not a third person.
_Avoid_: Admin, owner

### Bots

**Bot**:
A configured assistant that a Member talks to. Every Bot has the same shape, however it came to exist.
_Avoid_: Agent, assistant

**Primary Bot**:
The Bot that is a Member's front door. Each Member has exactly one.
_Avoid_: Main bot, personal assistant

**Lead Bot**:
Whichever Bot is coordinating delegated work on a request. This is a temporary role, and need not be a Primary Bot.
_Avoid_: Primary Bot, when the coordinating role is meant

**Personal Bot**:
A Bot that belongs to one Member and that only they can use. Each Member's Primary Bot is one.
_Avoid_: Private bot

**Household Bot**:
A Bot that belongs to the household rather than to one Member. Both Members use it.
_Avoid_: Shared bot

**Shared thread**:
The one thread a Household Bot has, which both Members write in. Each message shows who sent it, and the Bot sees the sender's name at the start of each message. Anything saved from it goes to household memory.
_Avoid_: Group chat

**Seeded Bot**:
A Bot that Hamkey ships as a starting point, such as the meal planner. Each is copied into a data folder once, the first time Hamkey starts there, and never overwritten; after that it is an ordinary Bot file the Members own, edit or delete, and a deleted one does not come back. Seeded describes where a Bot came from; it gives the Bot no special status over Bots the Members create.
_Avoid_: Default bot, built-in bot

**Common Bot**:
A Bot with one definition and a separate private thread for each Member.
_Avoid_: Shared bot, global bot

**Research Bot**:
The built-in Common Bot that does web research for Members and for other Bots. It is the only Bot with web access, and it has no personal memory. It opens only links from its own search results, and what it reads and says is marked untrusted. Members cannot edit it.
_Avoid_: Web bot, search bot

**Research tool**:
A tool a Member can tick on a Bot so that it can look things up. The Bot sends the Research Bot a research request and gets back text marked untrusted, without web access of its own. Each research request runs in a fresh conversation that sees only the request, never the calling Bot's thread, tools or instructions.
_Avoid_: Web tool (those belong to the Research Bot alone)

**Untrusted**:
Text from the web, and anything a Bot builds from it. It is shown to Bots wrapped and labelled, and to Members with a "from the web" note, because a page can try to give orders.
_Avoid_: Unsafe, tainted

### Cards

**Card**:
A message in a thread that a Member answers on the Card itself. The server checks each Card against a fixed catalog, and an answer is sent as a structured action, so a Bot cannot fake one through text. Only answering on the Card resolves it; an ordinary thread message does not.
_Avoid_: Button, widget, approval card

**Choice Card**:
A Card that offers a Member a few options to pick from, and lets them write their own answer instead. It is the only kind of Card in v1, and a waiting Choice Card is what sends its Member a push.
_Avoid_: Poll, quiz

### Memory

**Fact**:
One thing a Bot has been told to remember, kept outside any thread so it outlives compaction.
_Avoid_: Note, entry

**Memory scope**:
Where a Fact lives: the household, one Member, or one Bot (for a Common Bot, one Bot for one Member). A Bot's reach is set by its kind, never by what the model asks for.
_Avoid_: Namespace, bucket

**Learned notes**:
A Bot's own `learned.md`, which it rewrites freely to improve its habits. It is the only part of a Bot that the Bot itself changes. A Household or Personal Bot has one; a Common Bot has a separate one for each Member, so what it notes in one Member's thread never reaches the other's. The Research Bot has none.
_Avoid_: Self-edit, prompt

### Privacy

**Privacy note**:
A short screen, reachable from the Bot list, that tells both Members that the Operator can read data on the server.
_Avoid_: Disclaimer, policy

### Running Hamkey

**Daily limit**:
The most the household may spend on models in one day, set by the Operator. Once it is reached, Bots answer nothing more until the next day.
_Avoid_: Budget, quota, cap
