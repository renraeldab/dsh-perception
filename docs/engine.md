## Perception engine

The engine is the loop. **Activation** describes what each phase does; this chapter describes when a phase begins, what ends it, what it accepts from the user, and what it does while it waits.

### States

| State | Meaning |
|---|---|
| `stopped` | The engine is disabled and nothing is in flight. The skill stays installed and the buffers stay in memory. |
| `reconciling` | `SKILL.md` and `config.json` are compared with the snapshot, failing checkpoints are reverted, and the snapshot is replaced. |
| `sampling` | Every enabled source is sampled concurrently, with the tick deadline running. |
| `cancelling` | Cancellation has been sent and the in-flight processes are being reaped. |
| `delivering` | A digest exists and the engine is trying to hand it to the session. |
| `idle` | Waiting for the next tick. |

`stopped` and "disabled" belong together, but not instantly: a disable takes effect at the boundary of the phase that is running, so the engine can be disabled while it is still `sampling`. **Disabling** below has the details.

### Reconcile is outside the tick

`reconciling` is not counted against the tick interval, and the reasons form a chain:

1. It reads only `SKILL.md` and `config.json`.
2. Reading those two files takes next to no time, so the step can be treated as instantaneous.
3. An instantaneous step gives the same result inside or outside the tick, because it consumes no clock time either way.
4. Treating it as outside the tick is therefore free, and it avoids a re-entrancy problem: a tick that had to notice a changed `tickInterval` halfway through would also have to restart its own timing.

The chain rests on an assumption worth stating: if reconciling ever becomes slow — for instance if script validation is added back — step 2 stops holding and this placement has to be revisited.

The consequence is that the interval is measured from the entry into `sampling`, so one full period is `interval + reconcile`. The extra is accepted.

Reconcile also runs when the engine is `stopped` and the user changes a setting. There it is a step of that operation rather than a state, because a stopped engine has no phase to be in; what it does is identical.

### Transitions

| # | From | Guard | To | Action |
|---|---|---|---|---|
| 1 | `stopped` | the user enables the engine | `reconciling` | set the engine enabled |
| 2 | `stopped` | the user changes a setting | `stopped` | write the value into the snapshot and the skill files; reconcile in place, with transition 3's consequences except that no tick starts |
| 3 | `reconciling` | done, and the engine is enabled | `sampling` | latch `tickInterval` and `interrupt`; start the deadline; discard the buffer of every source that is gone |
| 4 | `reconciling` | done, and the engine is disabled | `stopped` | — |
| 5 | `sampling` | every sample has settled, and the engine is disabled | `stopped` | keep the buffers |
| 6 | `sampling` | every sample has settled, the engine is enabled, and the digest is not empty | `delivering` | build the digest as a view of the buffers |
| 7 | `sampling` | every sample has settled, the engine is enabled, and the digest is empty | `idle` | — |
| 8 | `sampling` | the deadline is reached | `cancelling` | send cancellation to the in-flight processes |
| 9 | `cancelling` | every process has been reaped, and the engine is disabled | `stopped` | keep the buffers |
| 10 | `cancelling` | every process has been reaped, and the engine is enabled | `delivering` | build the digest from what actually returned |
| 11 | `delivering` | the engine is disabled | `stopped` | abandon the attempt; keep the buffers |
| 12 | `delivering` | `interrupt` enabled and the host accepts | `idle` | send; clear the buffers |
| 13 | `delivering` | `interrupt` enabled and the host refuses | `idle` | keep the buffers |
| 14 | `delivering` | `interrupt` disabled and the session is idle | `idle` | send; clear the buffers |
| 15 | `delivering` | `interrupt` disabled, the session is busy, the deadline is not yet reached | `delivering` | wait |
| 16 | `delivering` | `interrupt` disabled, the session is busy, the deadline is reached | `idle` | keep the buffers |
| 17 | `idle` | the engine is disabled | `stopped` | — |
| 18 | `idle` | the deadline is reached | `reconciling` | — |
| 19 | `idle` | the user changes `tickInterval` | `reconciling` | `idle` ends; the new interval is measured from the next tick |
| 20 | `idle` | the user changes another setting | `idle` | it applies at the next reconcile |

Disabling is absent from this table as a transition: it is one flag, and every state but `stopped` reads it at its own boundary. That is what makes "close the engine" possible without a stop request in the middle of a sample.

`cancelling` waits for reaping, not for output, and it bounds its own wait; it is also what keeps a source to at most one live process at a time. When the deadline and "every sample has settled" fall in the same instant, the latter wins — the outcome is the same either way, because `delivering` always gets one attempt.

### Delivery rules

- **R1 — The mode is latched.** `tickInterval` and `interrupt` are read once, at transition 3. A user who changes either while a tick is running writes the new value, and the tick in flight keeps the value it latched, so no delivery can be reconfigured while it is in flight.
- **R2 — At least one attempt.** Entering `delivering` always performs one attempt before the deadline is consulted. That is why a tick whose sampling ran to the deadline can still deliver: it gets its one attempt, and only then does the deadline decide whether to wait.
- **R3 — Success depends on the mode.** With `interrupt` enabled, acceptance by the host is delivery. With `interrupt` disabled, delivery means the digest was sent while the session was idle; a busy session is not sent to at all.
- **R4 — Abandonment is lossless.** A failed attempt leaves the buffers untouched, so nothing is lost: the same observations are offered again next tick, after compaction and capacity have had another chance to act.

### The user's side

A setting has two possible authors — the user, acting in the UI, and the agent, editing the skill files — and the engine has to stay correct whichever writes first. The rule that makes that work is about order.

#### A write lands in the snapshot first

1. The new value is written into the snapshot.
2. It is written into the skill files.

A reconcile follows, at the point the table in the next subsection allows: at once while the engine is `stopped`, at the next tick while a tick is in flight.

Writing the snapshot first is what makes a revert harmless. If a file edit turns out to be illegal, the checkpoint restores the snapshot's value, and the snapshot already holds what the user just chose; the user's write cannot be undone by a revert, only replaced by a later write from either author.

Running reconcile afterwards is what makes a concurrent file edit harmless too. The file is judged exactly as it is at engine start: a legal edit replaces the snapshot, an illegal one is reverted. There is no merge and no lost update to reason about — the last writer to the file wins, and reconcile decides whether the result is allowed to stand.

> The write is recorded as a system event when it happens, whether or not its value survives the reconcile that follows. An event says the user acted, not that the value is still there.

#### What is accepted, and when

Four words cover the answer:

- **accepted** — the value takes effect now.
- **deferred** — the value is written and recorded now, and the tick in flight ignores it; the next reconcile reads it. Nothing is lost by waiting, because the value is already in the files.
- **waits** — the request is remembered and acted on when the phase in flight ends.
- **refused** — nothing is written and nothing is recorded.

| Operation | `stopped` | `reconciling` | `sampling` | `cancelling` | `delivering` | `idle` |
|---|---|---|---|---|---|---|
| enable the engine | accepted | — | — | — | — | — |
| disable the engine | — | waits | waits | waits | accepted at once | accepted at once |
| `tickInterval` | accepted | refused | deferred | deferred | deferred | accepted; `idle` ends |
| `interrupt` | accepted | refused | deferred | deferred | refused | deferred |
| a source's `enabled` | accepted | refused | deferred | deferred | deferred | deferred |
| a source's `compacted` | accepted | refused | deferred | deferred | deferred | deferred |

`reconciling` is the only state that refuses everything, and only because it is instantaneous: a refusal there costs the user nothing but a second click. In the other running states a refusal would leave the operation sitting on the user's screen doing nothing for most of a tick, which is worse than accepting it and letting the next reconcile pick it up.

`interrupt` is refused while `delivering` for a different reason: the digest in flight is already committed to the mode it latched, and accepting the change would let the user believe it applies to the message about to be sent. The same objection does not apply to `tickInterval`, which only affects when the next tick starts.

The two source fields the UI exposes are the switch and compaction. `title`, `description`, and `capacity` are the agent's, and only the skill files can change them.

#### Disabling

Disabling is not a transition: it clears one flag, and every running state reads it at its own boundary.

| State when the user disables | What happens |
|---|---|
| `reconciling` | the original reconcile completes, the snapshot is replaced, and the engine stops instead of sampling |
| `sampling` | the samples run to completion, or to the deadline; nothing is delivered; the engine stops |
| `cancelling` | the reaping completes; nothing is delivered; the engine stops |
| `delivering` | the attempt is abandoned at once, including a delivery that is waiting for the session to go idle |
| `idle` | the engine stops at once |

The buffers are kept in every case, so nothing that was sampled is thrown away, and re-enabling resumes with them.

> Disabling does not shorten a sample. A source that hangs costs the user one full interval before the engine can close, which is the price of never killing a process that might be about to return.

#### Requests are asynchronous

Every UI operation is a request, not a call. The engine acts on it at the boundary described above, which may be well after the click returns, and the UI shows an engine that is closing while it waits. The UI therefore must not promise immediacy, and must not offer a rapid series of operations whose effects it cannot show in order; both are specified in the UI document.

### Outside the engine

The engine runs only while perception is mounted on a workspace, inside a running DSH process, with a session bound. Losing the process, losing the connection, or unmounting the workspace ends the loop without a transition: there is no state for it, and nothing in the machine waits for a network or a mount.

- The buffers are in memory, so they are lost with the process. The skill and the snapshot are files, so they are not, and the engine starts `stopped` on top of them.
- Switching workspace is a close here, a migration of the skill, and an open there. The machine sees a stop and a start, never a move.

### Known trade-offs

- **A steering message that the user deletes is unrecoverable.** The digest was already cleared from the buffers at the hand-off, so there is nothing to re-send and nothing to notice. This is the one UI race the design does not attempt to survive.
- **A user write can lose to a file edit.** Both are recorded, but only one value survives the reconcile, and the loser is not announced. The user's write is safe from a revert, not from a legal concurrent edit.
- **Steering is fire-and-forget.** If the host accepts a digest but never inserts it, that tick's observations are gone and nothing reports it. This is the price of never waiting for a steering message to be read.
- **No catch-up.** A tick that overruns the interval starts the next one immediately, and the overdue time is not made up by running ticks back to back. No tick is skipped and none is replayed.
- **A disabled source's buffer is frozen.** It neither produces nor is consumed, so its contents wait for the source to be enabled again. On re-enabling, that backlog joins the next digest, stale by however long the source was off.
