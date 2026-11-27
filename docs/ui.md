# UI

Perception's only user surface is one entry in the DSH sidebar, directly below Automation tasks, opening a page of its own. That is the whole addition to the shell: no second settings area, no controls in the conversation, nothing in the composer. The page binds perception to a workspace and a session and exposes the few settings the user owns; the skill stays the agent's side of the same configuration.

The page is a view. The engine runs in the Host, so leaving the page, switching conversations, or reloading the client changes nothing about it, and the page redraws from whatever state the engine reports when it comes back.

## Before a binding

With nothing bound — a fresh install, or after unbinding — the page holds one action: bind a workspace and a session. There is no engine to configure until that exists, so nothing else is shown.

The dialog it opens is a draft, not an edit. It holds one choice, a workspace and a session together, and it changes nothing until Confirm; while it is open the engine keeps running exactly as before.

- The workspace comes from the workspaces DSH already knows. Perception does not create or register one.
- The session comes from the selected workspace, and only from it: the bound session has to resolve the same project root as the workspace, or the perception skill would not be in its catalog and the agent could not load it. Choosing another workspace clears the session.
- The session list also offers a new session. Confirming creates it in the selected workspace and binds it — the same Host path the sidebar's New Session uses, so no message has to be sent first. A blank session is hidden from DSH's session list until it becomes the current New Session or starts its first turn, so the binding shows it and can open it; perception's first delivery supplies that turn.
- Archived and subagent sessions are not offered. DSH refuses a model step for an archived session until it is restored, and perception serves a main agent only.

Confirm is inert until the choice differs from the current binding — for a first binding, until both are chosen. Cancel leaves everything as it was. The dialog cannot be dismissed by clicking outside and has no close control: Cancel and Confirm are the only ways out, and one of them has to be taken.

## The page

Once bound, the page has three sections — the binding, the engine, and the sources. Who may change what is the short version of the rest:

| Setting | User | Agent |
|---|---|---|
| the engine switch | yes | no |
| `interrupt`, `tickInterval` | yes | yes |
| a source's `enabled` | yes | yes |
| a source's `title`, `description`, `capacity` | display only | yes |
| add, remove, or rename a source | no | yes |

### Binding

The section shows the workspace by name and directory, and the session by title — untitled until it has one — with an action to open it. One Change action edits both together; the pair is the binding, so there is no way to change only one of them. It reopens the same dialog, prefilled, and its Confirm follows the same rule: nothing to confirm until the pair differs.

Unbind asks first, then drops the binding and removes the perception folder from the project; the snapshot, which lives in the harness home, stays. Whether the user unbinds, the bound workspace or session disappears, or the session is archived, the page returns to the state before a binding. The UI does not detect any of these on its own: it renders what the engine reports, and a binding whose workspace or session is gone — or archived — is reported as unbound.

### Engine

- **The switch.** It is the one setting that exists only here: not in `config.json`, and the agent can neither read nor change it. It is on after the first binding and keeps whatever the user leaves it at, across a Host restart too. Closing can take a phase boundary, so the switch shows the engine closing until it is off, and it cannot be turned back on before then.
- **`interrupt`.** A switch, off by default, shared with the agent, which sets it by editing `config.json`.
- **`tickInterval`.** An integer from 1 to 120, in minutes, default 2, shared the same way.

Both shared values show what the engine last accepted. An edit the agent makes appears after the activation that judges it, not when the file changes.

### Sources

One row per source, in list order: its `title` as the heading, its switch, its `description`, and its `capacity` (the default when the entry sets none). The switch is the only control; everything else is display, and there is no add, delete, or reorder here.

The list is the accepted one. A source the agent adds appears after the activation that judges the edit; an entry that fails is reverted or dropped by that judgement and never appears in its failed form. With no sources the section says so, and the way to add one is the skill, not this page.

## Waiting

Most of this page waits, and the page has to say so. The engine is one loop with phases: a request is answered at a phase boundary, and some values only apply at the next activation, so the page shows what the engine reports rather than what was clicked. While a request is outstanding its control is inoperable, and a second change to the same setting is refused rather than queued — the engine is never turned off and back on before it has stopped.

The engine switch waits the longest. Closing it does not preempt the phase in flight: a reconcile is never interrupted, a sample runs to completion or to its deadline, and only a delivery underway is abandoned at once. Until the engine reports itself off, the switch shows that it is closing.

`interrupt`, `tickInterval`, and a source switch settle sooner, because the engine accepts and writes the value at once; the activation already running ignores it and the next one applies it. They are requests all the same: the page waits for the acceptance, not for the effect.

A binding change or an unbind settles when the engine reports the new state, and until then the binding section stays inoperable. The dialog is the one thing that does not wait, because it does not act.

A refused or failed request changes nothing, and the page returns to the value it had.
