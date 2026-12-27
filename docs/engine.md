# Engine

The engine is the loop. **Activation** describes what each phase does; this chapter describes when a phase runs, what ends it, what the engine accepts while it runs, and what a request from the page does in each state.

## The binding

The engine runs for one bound pair: a workspace and a session it accounts for. Binding takes the workspace's main directory — the first directory of its default environment, where new sessions of the workspace start — as the bound directory, requires the session to resolve the same project root as that directory, and fixes the root for the binding. It deploys the archived tree into that root, with `SKILL.md` generated for the session; with no archive yet, the first pass creates the folder. The root is what puts the skill in the session's catalog, and the snapshot lives in the harness home and never moves.

- No pair, no engine. Enabling needs a valid one; without it nothing runs and the page shows the state before a binding.
- A pair is valid while the workspace and the session exist, the session is still accounted for by the workspace and is not archived, and the bound directory exists. When any condition fails, the engine closes at the same boundaries as a disable, reports unbound, removes the deployed folder if it can, clears the state, and drops the buffers; the snapshot stays in the harness home.
- The pair — workspace, session, bound directory, and project root — and the switch are written to `$DSH_HOME/perception/state.json`, beside the snapshot, and read back by a new Host process. A valid pair is restored from its recorded directory and root, with the skill folder deployed if it is missing, and the engine takes the saved switch: on resumes the loop at once, off stays `stopped`. A pair that fails the check is cleared, the folder removed if it can, and the page shows the state before a binding.
- Unbinding and rebinding require the engine to be off. The page closes it first and applies the change only then; after a rebind it restores the switch if it was on, and an unbind leaves no switch to restore.
- Rebinding within the same project root keeps the deployed folder and the buffers; the next reconcile rewrites `SKILL.md` for the new session.
- Rebinding across project roots removes the folder from the old root and deploys the snapshot into the new one. The sources travel with the snapshot, so the buffers travel too.
- The root is resolved when the pair is bound, not on every pass. A later `.git` above the bound directory or a different workspace main directory does not move the bound directory or its root; binding again resolves the current root.

> The folder belongs to the project and the snapshot to the harness home: removing the folder — an unbind, a deleted workspace — leaves the sources intact, and the next binding deploys them again. The buffers are only memory: a change of binding keeps them, an unbind or a lost pair drops them.

## States

| State | Meaning |
|---|---|
| `stopped` | Disabled; nothing is in flight. The skill and the snapshot are on disk, the buffers in memory. |
| `reconciling` | The folder is judged against the snapshot, repaired, and `SKILL.md` regenerated; the result replaces the snapshot. |
| `sampling` | Every enabled source runs, each as its own process, with the deadline running. |
| `delivering` | A digest exists and the engine is trying to hand it over. |
| `idle` | Waiting for the next activation to be due. |

`stopped` and "disabled" do not begin together: no request preempts a reconcile or a sample, so a disable waits for the phase and a sample that is already running finishes first. The only thing that ends a sample early is the deadline, which kills it and discards its output. **Disabling** has the cases.

`idle` is the engine's wait between activations. Whether the session is idle is a delivery question, covered below.

## The tick

A tick is one activation's span, measured from the moment sampling begins.

- The deadline is that moment plus `tickInterval`. At the deadline, a sample still running is killed, a delivery still waiting is abandoned, and the next activation is due.
- The next activation starts at the deadline, or at once if the current one runs past it. An overrun pushes the schedule; nothing is skipped and nothing is caught up.
- The interval is latched when sampling starts; a change taken after that applies to the one after. While the engine is `idle`, a change moves the pending start instead; if the new time has passed, the next activation begins at once.

Reconcile sits outside the tick, and the interval is measured from the entry into sampling. The reason is scheduling: reconcile is normally the cheapest phase, and treating it as instantaneous means a changed `tickInterval` never restarts a tick already in progress. The price is that one period is `interval + reconcile`; a folder large enough to make the mirroring slow would make that price visible.

## Transitions

| # | From | Guard | To | Action |
|---|---|---|---|---|
| 1 | `stopped` | the user enables, and the pair is valid | `reconciling` | mark enabled |
| 2 | `stopped` | a shared setting changes | `stopped` | write the snapshot and the files; reconcile in place |
| 3 | `reconciling` | done, and enabled | `sampling` | latch `tickInterval`, `interrupt`, and the enabled sources; start the deadline |
| 4 | `reconciling` | done, and disabled | `stopped` | — |
| 5 | `sampling` | every sample has settled, enabled, and the digest is not empty | `delivering` | build the digest |
| 6 | `sampling` | every sample has settled, enabled, and the digest is empty | `idle` | — |
| 7 | `sampling` | every sample has settled, and disabled | `stopped` | keep the buffers |
| 8 | `delivering` | the hand-off is accepted | `idle` | clear every buffer that fed the digest |
| 9 | `delivering` | `interrupt` is off, the session is busy, and the deadline is not reached | `delivering` | wait |
| 10 | `delivering` | the attempt ends without a hand-off, or the wait reaches the deadline | `idle` | keep the buffers |
| 11 | `delivering` | disabled | `stopped` | abandon the attempt; keep the buffers |
| 12 | `idle` | the deadline is reached, and enabled | `reconciling` | — |
| 13 | `idle` | disabled | `stopped` | — |

A sample still running at the deadline is killed and reaped before the digest is built, so its timeout is in a buffer by the time the digest is made. The digest is built once, when sampling has settled; a wait inside `delivering` does not rebuild it.

## Delivery

- **R1 — The activation is latched.** `tickInterval`, `interrupt`, and the enabled list are read once, entering `sampling`. A change taken after that read applies to the next activation, so no message in flight can be reconfigured under it.
- **R2 — One attempt.** Entering `delivering` makes an attempt before the deadline can end anything: with `interrupt`, the injection; without it, the message, sent only if the session is idle. Only the busy-session case leaves anything to wait for.
- **R3 — Acceptance is the hand-off.** The digest counts as delivered when the host accepts it: the injection, or the normal message sent while the session is idle. Acceptance clears every buffer that fed the digest, in full.
- **R4 — Abandonment is lossless.** An attempt that ends without acceptance leaves every buffer untouched, so the next activation offers the same observations, one interval older, with capacity having had another chance to drop the oldest.

## The user's side

A setting has two possible authors, the user's page and the agent's files, and the engine has to stay correct whichever writes first. The page reaches only four things; the rest are the files'.

| Setting | Page | Files |
|---|---|---|
| the engine switch | yes | no — it is not in `config.json` |
| `interrupt`, `tickInterval` | yes | yes |
| a source's `enabled` | yes | yes |
| a source's `title`, `description`, `capacity` | display only | yes |
| add, remove, or rename a source | no | yes |

### A page write lands in the snapshot first

1. The value goes into the snapshot.
2. It goes into `config.json`.
3. A reconcile follows when the state allows it.

For a value the page shares with the files, the order is what makes the user's write safe from a revert: a revert restores the snapshot, which already holds the new value, so the user's write can only be replaced by a later write from either author. The reconcile that follows treats a concurrent file edit like any other edit: the last writer wins, and the judgement decides whether the result stands.

The write is field-level: only the value the page changed is put into `config.json`, so an edit the agent made to another field is left as it is. If the file cannot be parsed at that moment, there is no field to preserve, and the write starts from the snapshot — the state the reconcile would restore anyway.

### What is accepted, and when

Two answers cover it:

- **accepted** — taken at once; the value is written and recorded.
- **waits** — taken when the phase in flight ends; nothing is written until then.

| Operation | `stopped` | `reconciling` | `sampling` | `delivering` | `idle` |
|---|---|---|---|---|---|
| enable | accepted | — | — | — | — |
| disable | — | waits | waits | accepted; abandons the attempt | accepted |
| `tickInterval` | accepted | waits | accepted | waits | accepted |
| `interrupt` | accepted | waits | accepted | waits | accepted |
| a source's `enabled` | accepted | waits | accepted | waits | accepted |

Enabling also needs a valid pair. Binding operations are not in the table: they are taken only while the engine is off, because the page closes it first.

`reconciling` is normally over in a moment, and a setting change that waits for it is written before the activation latches, so the sampling that follows already sees it.

`delivering` holds a setting change longer than the other phases: it waits for the whole activation to end, not just the phase. The digest was built from the buffers and acceptance clears them whole, so a record written after the build would be lost by the clear that follows.

A `tickInterval` accepted while the engine is `idle` moves the pending start instead of waiting for the next activation.

### Disabling

A disable is a request like any other: it is taken at the boundary of the phase in flight, except in `delivering`, where it is taken at once.

| State when the request arrives | What happens |
|---|---|
| `reconciling` | the pass completes; nothing is sampled; `stopped` |
| `sampling` | the samples settle, by returning or at the deadline; nothing is delivered; `stopped` |
| `delivering` | the attempt is abandoned at once, including a wait for an idle session; `stopped` |
| `idle` | `stopped` at once |

The buffers are kept in every case, so re-enabling resumes with them.

> Disabling does not shorten a sample. A source that hangs costs up to one interval before the engine can close, which is the price of never killing a process that might be about to return.

### Requests

Every operation is a request, not a call. The page shows waiting until the engine answers, keeps the control inoperable while it does, and offers no second request to queue; it renders the answer, never the click. A request that arrives while a phase is running is never dropped; **What is accepted, and when** says whether it is written at once or waits for a boundary.

Because a phase boundary can be most of an interval away, the page cannot promise immediacy. That is why it shows an engine that is closing rather than one that is off, and why a change of binding waits for the engine to report the new state.

## Outside the engine

The loop runs only while a DSH process hosts it and a pair is bound. Losing the process ends it without a transition: there is no state for it, and nothing waits for a network.

- The buffers are memory, so they are lost. The skill folder, the snapshot, and `state.json` are on disk, so they survive; a new process restores the pair and the switch, and an engine that was on resumes.
- The engine keeps no clock across that loss: the first activation after a start runs immediately, not at the old deadline.

## Known trade-offs

- **A steering message the user deletes is unrecoverable.** The digest was cleared at the hand-off, so there is nothing to re-send and nothing to notice.
- **A page write can lose to a file edit.** The reconcile accepts whatever legal value the file holds, and no record says which of the two writes survived.
- **Steering is fire-and-forget.** If the host accepts a digest but never inserts it, that activation's observations are gone and nothing reports it.
- **No catch-up.** An overrun pushes the next activation instead of queueing ticks, and the overdue time is never made up.
- **A disabled source's buffer is frozen.** It is neither sampled nor delivered, so it waits, stale, until the source is enabled again.
- **Unbinding or moving to another root discards edits made since the last pass.** The deployed folder is removed, and the snapshot holds only the last reconciled state.
- **The root is fixed when the pair is bound.** A later `.git` above the bound directory or a change of the workspace's main directory leaves the deployed folder and the binding where they are; binding again resolves the current root.
