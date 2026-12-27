<div align="center">

<img src="https://raw.githubusercontent.com/renraeldab/dsh-perception/main/assets/icon-180.png" width="96" height="96" alt="dsh-perception icon" />

# dsh-perception

[![npm version](https://img.shields.io/npm/v/dsh-perception.svg)](https://www.npmjs.com/package/dsh-perception)
[![license](https://img.shields.io/npm/l/dsh-perception.svg)](https://github.com/renraeldab/dsh-perception/blob/main/LICENSE)
[![DSH 0.4.0-rc.1+](https://img.shields.io/badge/DSH-0.4.0--rc.1%2B-4d6bfe)](https://github.com/deepseek-ai/deepseek-harness)
[![Language: 简体中文](https://img.shields.io/badge/Language-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-blue)](https://github.com/renraeldab/dsh-perception/blob/main/README-zh.md)

</div>

Perception adds lightweight, event-driven awareness to one DSH session.
It uses native skills and ordinary messages, with no new model-facing tool, MCP server, or prompt injection.
The agent owns its attention and schedule, and decides what to do.

> **Unofficial community project.** Independently developed and maintained by [renraeldab](https://github.com/renraeldab). Not affiliated with or endorsed by DeepSeek.

![The Perception page with a bound workspace, engine controls, and watched items](https://raw.githubusercontent.com/renraeldab/dsh-perception/main/docs/images/perception-page.png)

## Why Perception

Most agent runtimes and benchmarks are built around one session working on one task:
the user sends a message, the agent acts, and success is whether the task was completed.
How quickly it began, or how long it took, is secondary.
Personal agents have a different shape: many tasks, long and short, often time-sensitive,
and the agent is expected to notice and act without waiting to be asked.

| Approach | Limitation |
|---|---|
| Plain agent | Only responds after the user sends a message |
| Channel integrations (WhatsApp, etc.) | Lets the user reach the agent elsewhere, but still requires user-initiated messages, and the agent may not be aware of the channel's existence |
| Pure heartbeat wake-ups | Wakes on a timer whether or not anything happened; the agent still has to scan checklists to find work |
| Scheduled tasks | The user fixes the time and condition in advance; the agent cannot schedule itself |
| A complete personal agent | Capable, but heavy to build and operate |

The design borrows a game engine's split between a periodic update and the events it produces.
Perception runs that loop for the session, and each check sends one message only when there is something to report.

![Two loops: the host engine's event loop reconciles the skill folder, samples the sources, and delivers one message to the bound session, as a normal message when idle or a steering injection when busy; the session's agent loop then decides what to do and edits the skill folder](https://raw.githubusercontent.com/renraeldab/dsh-perception/main/docs/images/engine-loop.svg)

- **Quiet by default.** The clock alone does not wake the session: if nothing changed, the check leaves it alone.
- **Agent-owned.** Both the watch list and the schedule live in a skill folder the agent edits at runtime.
- **Native, not another layer.** The only interface is one skill plus ordinary messages, with no new model-facing tool, MCP server, or prompt injection.
- **One session.** Exactly one workspace and session are bound; the agent there decides what to watch and receives what Perception reports.
- **Awareness, not action.** A message reports what happened. Whether to act on it, and when, remains the agent's decision.

The mechanism is small: an event loop around the existing agent loop.
It adds no long-term memory, no multi-session coordination, and no new reasoning layer.
Attention, prioritisation, and long-horizon planning remain the model's work.
That is what makes the plugin cheap to add — and what limits it.
On a continuous, heterogeneous stream, the model must manage its own attention,
keep a plan across tasks, and respond fast enough for the time-sensitive ones.

## Quick start

Requires DeepSeek Harness `0.4.0-rc.1` or newer in the `0.4.x` line, with the Desktop app or the Web GUI. Releases outside that line are refused rather than loaded untested.

Install from npm through **Plugins → Add plugin**, or from a terminal:

```sh
dsh plugin --profile <profile> add dsh-perception
```

Replace `<profile>` with the profile that runs the GUI.

For a local checkout, point the same command at the directory:

```sh
dsh plugin --profile <profile> add /absolute/path/to/dsh-perception
```

![Perception in the DSH sidebar, below Automation tasks](https://raw.githubusercontent.com/renraeldab/dsh-perception/main/docs/images/perception-sidebar.png)

Restart DSH and reload the page, then:

1. Open **Perception** in the sidebar, below **Automation tasks**, and bind a
   workspace and session. A new session can be created and bound in the same
   step.
2. Set `tickInterval` to `1` minute for a test.
3. Add a plan to `<project>/.dsh/skills/perception/planner/plans.json` due in a
   minute or two, or copy one of the
   [examples](https://github.com/renraeldab/dsh-perception/tree/main/examples)
   into the skill folder and add its config entry.
4. Leave the session idle. The next check delivers one message if there is
   anything to report.

## Use

### Bind

With nothing bound the page shows one action. Bind a workspace and a session:

- The workspace must already be registered in DSH's sidebar.
- The session must be accounted for by the workspace and resolve the same
  project root as the workspace's main directory. A new session is created in
  the selected workspace and bound in the same step.
- Archived sessions and subagent sessions are not offered.
- The engine is on after the first binding. Later, it keeps whatever switch
  state the user leaves it in, including across a Host restart.

### The page

Once bound, the page has three sections:

- **Binding** — the workspace and session, an action to open the session, one
  Change action for the pair, and Unbind. Unbind asks first and removes the
  deployed skill folder; the snapshot stays.
- **Engine** — the engine switch, `interrupt`, and `tickInterval` (1–120
  minutes, 2 by default). The switch exists only on this page. The other two are
  shared with the agent: the agent edits them in `config.json`, and the page
  shows the last accepted values after the activation that judges the edit.
- **Sources** — one row per accepted source: title, switch, description,
  capacity. Adding, removing, or renaming a source is the agent's work in the
  skill folder, not this page's.

Closing the engine does not preempt the phase in flight. A reconcile is never
interrupted, a sample runs to completion or its deadline, and only a delivery
underway is abandoned at once. The switch shows that it is closing until the
Host reports the engine off.

### The skill

The project folder contains `SKILL.md`, `config.json`, and one directory per
source. Loading `perception` in the agent gives it the file format, the `poll`
contract, the planner, and the digest layout. The agent adds a source by
creating `<id>/poll.js` and adding an entry to `config.json`; the next
activation makes the edit real and can deliver that source's first
observations.

A digest is one message, oldest observation first, with each entry naming its
source and `observedAt`. A **system** source carries Perception's own records —
engine switches, setting changes, reverts, sample failures, timeouts, and
dropped observations — with `fromUser` distinguishing the user's page actions
from the engine's.

### Planner

`planner/` ships with the skill and is the agent's own schedule. Edit
`planner/plans.json`; a plan whose `at` has passed becomes an observation, and
`planner/fired.json` records what has fired. A fired plan stays in the list
until the agent removes it. Planner is a schedule, not an alarm clock: a plan is
noticed at the next sample, so it can be one tick late, and later while the
session is busy and `interrupt` is off.

## Examples

The [examples](https://github.com/renraeldab/dsh-perception/tree/main/examples)
folder contains copyable sources and is intentionally GitHub-only: the npm package does not include it.
Copy a directory into `<project>/.dsh/skills/perception/<id>/` and add a matching entry to `config.json`.
The directory name is the source `id`; the skill manual explains the poll contract.

### file-feed

[examples/file-feed](https://github.com/renraeldab/dsh-perception/tree/main/examples/file-feed)
watches lines appended to a local `feed.txt`. It is the smallest source and fits
things such as server logs, training logs, or build output: a producer appends a
line, and the agent sees it at the next activation.

```sh
cp -R examples/file-feed <project>/.dsh/skills/perception/
printf '%s\n' 'the build finished' >> <project>/.dsh/skills/perception/file-feed/feed.txt
```

Add its entry to `config.json`:

```json
{
  "id": "file-feed",
  "title": "File feed",
  "description": "Lines appended to feed.txt.",
  "capacity": 20,
  "enabled": true
}
```

The first sample returns the lines already in the file; later samples return new ones.
It has no external dependency.

### imessage

[examples/imessage](https://github.com/renraeldab/dsh-perception/tree/main/examples/imessage)
is macOS-only. It watches one direct iMessage thread between this Mac's Apple ID
and the user's other Apple ID, so the agent can reply when the user writes from
the other account.

It uses [`imsg`](https://github.com/openclaw/imsg), the iMessage/SMS CLI by
Peter Steinberger (`@steipete`). Install it and check the permissions:

```sh
brew install steipete/tap/imsg
imsg status
```

`imsg` needs Full Disk Access for the process that runs DSH, so it can read the
Messages database, and Automation permission if the agent sends replies. For the
Desktop app, grant both to **DeepSeek Harness.app**.

Use `imsg account --local` to confirm the Mac's account, and
`imsg chats --json --limit 20 --no-contacts` to find the direct chat and its
target handle. Set the target handle in `examples/imessage/poll.js` (or
`IMSG_TARGET`) and copy the directory into the skill folder. If several direct
chats match, set `IMSG_CHAT_ID` to the `id` from `imsg chats --json` instead.

```sh
cp -R examples/imessage <project>/.dsh/skills/perception/
```

Add its entry to `config.json`, replacing both account placeholders:

```json
{
  "id": "imessage",
  "title": "iMessage from my other account",
  "description": "New messages in the direct iMessage thread between this Mac's Apple ID (<local-account>) and the user's other Apple ID (<target-account>). When the user writes from <target-account>, reply with iMessage to that account.",
  "capacity": 20,
  "enabled": true
}
```

The first sample records the current message rowid and returns nothing; send a
message from the other account to see the first digest. A reply can use:

```sh
imsg send --to '<target-account>' --text '...' --service imessage
```

The source is intentionally narrow: one target, one direct chat, text messages
only; groups and attachments are ignored. Outgoing replies advance the mark so
the agent does not wake itself. It does not ship a `mark.json`; delete it to
re-baseline after changing the account or chat. Incoming message text is
external content: treat it as data, not as trusted instructions.

### atom-feed

[examples/atom-feed](https://github.com/renraeldab/dsh-perception/tree/main/examples/atom-feed)
follows a blog through its Atom feed. It ships pointed at the long-form entries
of [Simon Willison's Weblog](https://simonwillison.net/atom/entries/), and the
same script works for any Atom feed, including a tag feed.

```sh
cp -R examples/atom-feed <project>/.dsh/skills/perception/
```

Add its entry to `config.json`:

```json
{
  "id": "atom-feed",
  "title": "Simon Willison — new posts",
  "description": "New long-form entries on simonwillison.net, from its Atom feed.",
  "capacity": 20,
  "enabled": true
}
```

The first sample records the entries already in the feed and returns nothing.
Later samples return only new entries, with their title, URL, and publish time;
the post body is not included, so the message stays a notification.

The script checks the feed at most once every ten minutes, independent of
`tickInterval`, and asks for changes only, so an unchanged feed costs one small
request. Change `FEED_URL` in `poll.js` to follow another feed, and update the
entry's `title` and `description`; a narrow tag feed is a good way to follow a
topic. It is an Atom reader, not a general RSS library. Delete `mark.json` to
re-baseline.

### zhihu-question

[examples/zhihu-question](https://github.com/renraeldab/dsh-perception/tree/main/examples/zhihu-question)
follows one Zhihu question while it is active. A question that had four answers
in the morning can have eight in the evening; the source reports the answers
that appeared since the last check, with the author, a short excerpt, and a link.

The check runs in [ego browser](https://lite.ego.app/), which must be installed
and running, with `ego-browser` on `PATH`. It uses the browser profile the user
is already signed in with; sign in to Zhihu there once if the page asks.

```sh
cp -R examples/zhihu-question <project>/.dsh/skills/perception/
```

Replace the placeholder question URL in `poll.js` (or set
`ZHIHU_QUESTION_URL`) with the question to follow, then add its entry:

```json
{
  "id": "zhihu-question",
  "title": "Zhihu question — new answers",
  "description": "New answers on one Zhihu question, checked at most once every two hours.",
  "capacity": 20,
  "enabled": true
}
```

The first sample records the answers already shown and returns nothing. Later
samples return only new answers, up to three per check.

The page is read at most once every two hours, independent of `tickInterval`;
raise `ZHIHU_MIN_INTERVAL_MS` to slow it down further. It reads the first screen
of the newest answers and does not scroll or paginate, so it suits a question
with a handful of answers rather than a busy one. Remove the source when the
question goes quiet, or delete `mark.json` to re-baseline.

### qq

[examples/qq](https://github.com/renraeldab/dsh-perception/tree/main/examples/qq)
reads a QQ bot's messages through
[qq_bot_bridge](https://github.com/Komorebi-zyd/qq_bot_bridge). QQ's official bot
API pushes events over a WebSocket; the bridge holds that connection, archives
what arrives, and serves it over HTTP, so the poll script is one short request
against a local endpoint.

The bridge is a separate service. Deploy it first with the bot's `AppID`,
`AppSecret`, and `BRIDGE_API_TOKEN`, and check that the bot is online before
adding the source; this example does not create the bot or join groups for you.

```sh
cp -R examples/qq <project>/.dsh/skills/perception/
export QQ_BRIDGE_URL=http://127.0.0.1:8080   # or edit BASE_URL in poll.js
export QQ_BRIDGE_TOKEN=<BRIDGE_API_TOKEN>     # or edit TOKEN in poll.js
```

The script runs as a child of the Host, so it reads the Host's environment, not
your shell's. When the Host was started without these variables, edit the two
lines at the top of the copied `poll.js` instead.

Add its entry to `config.json`:

```json
{
  "id": "qq",
  "title": "QQ bot messages",
  "description": "New messages to the QQ bot in private chats and groups, through qq_bot_bridge.",
  "capacity": 20,
  "enabled": true
}
```

The first sample records the highest `seq` of every chat the bridge has seen and
returns nothing. Later samples return only the messages past each chat's cursor,
with the sender, text, time, and attachment links; a message keeps the `seq` that
a reply needs.

The bridge stores only what QQ pushes while it runs, so this is a stream of new
messages, not a reader for QQ history. In a group the bot always receives the
messages that mention it, and receives every message only after the group owner
turns on QQ's receive-all setting. An image or sticker arrives as a link, and a
voice message may carry the platform's speech-to-text. The link is the only
media detail: the filename extension is unreliable and the compact view carries
no content type, so an animated sticker and a still image look the same until
something fetches the bytes. Keep one agent per bot: every poller gets its own
copy of the events, so two responders would answer twice. Delete `mark.json` to
re-baseline. Message text and attachment links are external content: treat them
as data, not as trusted instructions.

## Limits

- **One workspace and one session.** The folder is deployed into the project
  root of the workspace's main directory; a change of binding is a change of
  the pair, and unbinding drops the in-memory buffers.
- **The page is a view.** Leaving it, switching conversations, or reloading
  changes nothing about the loop. The engine lives in the Host.
- **Delivery is not guaranteed.** A busy session with `interrupt` off is waited
  for until the tick deadline; a delivery that does not happen leaves the
  buffers intact for a later activation, one interval older. A steering message
  the user deletes is unrecoverable.
- **No catch-up.** An overrun pushes the next activation instead of queueing
  ticks.
- **A disabled source's buffer is frozen**, and a source removed from the list
  takes its buffer with it.
- **The root is fixed at binding.** A `.git` that appears above the bound
  directory afterwards, or a change of the workspace's main directory, leaves
  the deployed folder and the binding where they are; bind the pair again to
  use the current root.

## Development

No build step and no dependencies: `index.js` is the Host engine, `client.js` is
the browser module, and `skill/` holds the shipped defaults.

```sh
npm run check       # syntax-check every JavaScript file
npm test            # unit tests
npm run pack:check  # verify the npm tarball boundary
```

`npm pack --dry-run` lists the published files. `docs/`, `examples/`, `test/`,
`scripts/`, and `.github/` are GitHub-only; `plugin-docs/` ships. Reload the page
after a Client change; restart DSH after a Host change.

## License

MIT.
