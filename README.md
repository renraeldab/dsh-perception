# dsh-perception

Perception is a notification layer for one DeepSeek Harness session. It samples
the sources in a DSH skill folder and wakes the bound session only when there is
something to say. Observations arrive as ordinary messages; acting on them
remains the agent's decision.

It is not a channel, a scheduler UI, or a heartbeat: an activation samples every
enabled source, builds one digest from what the buffers hold, and hands that
digest to the session — or quietly ends when there is nothing new.

## Requirements

- DeepSeek Harness `0.2.2-rc.5` or later, below `0.3.0`.
- The Web GUI, because Perception's only user surface is a sidebar page.
- One workspace and one session to bind. Sources live in that project's
  `.dsh/skills/perception` folder; the snapshot lives in `$DSH_HOME/perception`.

## Install

Open **Plugins → Add plugin** in DSH and install this directory (the absolute
path of this checkout). The bundle inserts the `perception` Host plugin and its
Client page. After the installation row reports applied, reload the page once
and open **Perception** in the sidebar, directly below **Automation tasks**.

## Use

### Bind

With nothing bound the page shows one action. Bind a workspace and a session:

- The workspace must already be registered in DSH's sidebar.
- The session must resolve the same project root as the workspace. A new session
  is created in the selected workspace and bound in the same step.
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

## Limits

- **One workspace and one session.** The folder is deployed into that project's
  skill root; a change of binding is a change of the pair, and unbinding drops
  the in-memory buffers.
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
- **The root is fixed at binding.** A `.git` that appears above the workspace
  afterwards hides the skill until the pair is bound again.

## Development

The package has no build step: `index.js` is the Host engine, `client.js` is
the browser module, and `skill/` holds the shipped defaults. Run JavaScript
syntax checks with `node --check` on the Host files and `client.js`. A Client
change appears after a page reload; a Host change needs a DSH restart, because
the running process keeps the loaded module generation. The repository's
`docs/` folder is the design documentation and is excluded from the npm
package (`plugin-docs/` is the bundle's detail asset).

## License

MIT.
