# System event

A system event is perception's own log: something it did, something it failed to do, or something the user changed about it. To the agent it arrives as an observation from a source — merged into the digest, ordered with the others, delivered and read the same way. Everything else about it differs. It is not declared, not configured, and not produced by a script; it is recorded as it happens, and it is the only channel through which perception describes its own behaviour.

## The system source

All records come from one source, with the reserved `id` `system`.

- It exists for as long as perception does, and is always enabled. It has no entry in `config.json`, no directory in the skill, and no `poll` script: the core is its implementation.
- It has a buffer and delivery like a declared source. Records are never merged: two identical failures stay two records.
- Its capacity is 40 and cannot be configured. When it overflows, the oldest record is dropped, and that drop is not itself recorded.
- It has no row in the UI, which lists declared sources only. `SKILL.md` describes it, because the records are addressed to the agent.
- The agent can neither declare it, remove it, nor silence it.

> The reserved `id` is unavailable to a declared source, so `system` always means the same thing in a digest.

## The record

The shape is an ordinary observation.

- `sourceId` is `system`.
- `observedAt` is when perception made the record.
- `body` carries two fields: `content`, one short sentence naming what happened, and `fromUser`, a boolean.

`content` is free text. The examples below are the vocabulary the agent will see: `source github: sample timed out`, `engine disabled`, `sources restored from the snapshot`, `tickInterval set to 5`.

`fromUser` is true only when the record describes an action the user took in the UI. The UI can write four things — the engine switch, `interrupt`, `tickInterval`, and a source's `enabled` — and a record for one of them is true when the UI wrote it. Everything else is false, including `interrupt`, `tickInterval`, and a source's `enabled` when they came from the skill files, and every failure, repair, and file edit. Some records can only be false: nothing in the skill can switch the engine, and the UI never writes a value a check would reject.

`observedAt` is not always the moment of the cause: a timeout is recorded once the process cancelled by the deadline has been reaped, and a file edit is recorded when the next reconcile notices it. There is no second timestamp; the record says when perception learned it.

A record describes the engine, not the page. The page supplies one fact — that a command came from the user — and the engine writes it into `fromUser`; what is recorded, and when, is the engine's account.

## What is recorded

The kinds are closed: `content` varies with the object, but nothing outside this list is recorded. The split is the flag — the first table is `true`, the second is `false`.

### From the UI

| The user... | `content` |
|---|---|
| enabled the engine | `engine enabled` |
| disabled it | `engine disabled` |
| changed the interval | `tickInterval set to 5` |
| changed the interrupt mode | `interrupt enabled` |
| switched a source on or off | `source github disabled` |

A record is made when the engine takes the command, not when the user clicked: a close that arrives during a sample is recorded once the sample ends and the engine starts closing.

Binding is not a record of its own. A binding is required before the engine can start, and an unbind closes the engine first, so the user's action shows up as `engine disabled`; a change of binding can produce the same switch. The record follows the engine's state, not the UI's actions — the page is one way to reach the switch, and the event says what happened to the engine, not which control was used.

### From the engine or the files

| Something happened | `content` |
|---|---|
| a setting failed a check | `interrupt reverted to false` |
| `SKILL.md` drifted | `SKILL.md regenerated` |
| `config.json` could not be read | `config.json restored from the snapshot` |
| the list failed a check | `sources restored from the snapshot` |
| the folder was gone | `skill restored from the snapshot` |
| a new entry failed a check | `source github rejected: capacity is not an integer` |
| an entry was accepted | `source github added` |
| an entry disappeared | `source github removed` |
| a field was accepted with a new value | `source github: capacity set to 50` |
| a field failed a check | `source github: capacity reverted to 20` |
| a source's `enabled` changed in a file | `source github enabled` |
| a sample failed | `source github: sample failed` |
| a sample ran out of time | `source github: sample timed out` |
| observations were evicted | `source github: dropped 3 oldest observations` |

> The reverts line up one to one with the checkpoints: `config.json` is the whole file, `tickInterval`, `interrupt`, and a source field are single fields, and `sources` is the whole list. `skill restored` is not a checkpoint but a restore, and it is the only record that describes work outside the diff.

## Recording is continuous

A record is made where the thing happens and enters the buffer immediately. It is not sampled on the clock, so the failure is already in the buffer when the digest is built: a timeout appears in the delivery of the activation that produced it, not the one after.

- A timeout is known only once the process cancelled by the deadline has been reaped, which happens after sampling and before the digest is built.
- A file edit is known when the reconcile of that activation reads the file.

Records are made whether or not the engine is enabled. Stopping the engine, changing a setting, and starting it again produce three records, delivered together after the restart.

> The digest is a view, so a record made while the message waits for the session is not in it. That does not make the clear partial: it happens once, at the hand-off, and takes the whole buffer. A wait that ends without a hand-off — the deadline, a close — clears nothing and keeps everything for the next run.

## What is not recorded

- **A delivery that did not happen.** A record for it would be made on every failed activation, and a failed delivery produced nothing else, so the report would keep postponing the delivery it reports. A missing digest is the signal.
- **A second change while the first is pending.** The page keeps the control inoperable until the first settles, so no second request reaches the engine.
- **The binding itself.** Only the engine switch it performs is recorded; the binding is not.
- **A deploy.** Writing the skill folder from the snapshot — when a binding is made, or restored at start — is not a repair, so it is not recorded.
- **A restored switch.** A new Host process returning the engine to the state it had is not a change, so it is not recorded.
- **A drop from the system buffer's own overflow.** The record would take the space it reports.

## Trade-offs

- **Only what an activation saw is recorded.** An edit that is saved and undone between two reconciliations leaves no trace.
- **Repetition stays repetition.** There is no merge, so the same failure recorded twice is two records. A delivery clears the buffer, so this only accumulates while deliveries fail: then the buffer holds one record per activation, and its capacity is the only bound.
- **`fromUser` names the cause, not the session.** A `false` record from a file edit may describe the bound agent's own edit or another session's.
- **A `fromUser` record is made when the engine takes the command.** It says the user asked, not that the value survived; a later write from either author can replace it without changing the record.
