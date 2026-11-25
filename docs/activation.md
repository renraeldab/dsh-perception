## Activation

An activation is one pass of the loop: reconcile the skill, sample every enabled source, read what the buffers hold, and deliver it. The phases below describe what each one does; their timing and the states the engine moves through are described under **Perception engine**.

A tick never overlaps the next one. It starts one tick interval after the previous tick started, so a slow activation delays the schedule instead of stacking on top of it. The interval is `tickInterval` in minutes, default 2, and never finer than one minute.

### Reconcile

Every activation runs the same three steps, before anything is sampled:

1. Diff the live skill against the approved snapshot.
2. Repair whatever fails a checkpoint, taking the revert values from the snapshot.
3. Store the repaired state as the new approved snapshot.

How a failure is repaired is described under **Checkpoints**. Reconciling first is not incidental: sampling must use the sources that survived it, so a source removed from `sources` is not sampled at all, and a source added in this very edit never runs before it has passed. A removed source takes its buffer with it.

### Sample

Every enabled source is sampled, concurrently, each by running its own `poll` script. Sources do not wait for each other: one source failing neither stops nor blocks the rest. A sample appends to its own buffer only, where compaction and capacity apply as described under **Source**.

#### Timeout

A sample that takes longer than one tick interval is cancelled. Cancelling kills the process and discards whatever it had produced, so nothing from it enters the buffer. The engine moves on as soon as the process has been reaped, and the next tick samples the source again from scratch.

The cancellation is reported as a system event, so the agent learns that its script did not finish in time. The timeout is a guarantee rather than a tunable limit: sampling always terminates, so no script — however it is written — can stall perception.

### Collect

Once sampling has finished, a digest is built from what the buffers hold:

- it is a view, not a drain: the buffers are untouched until the digest has been handed off;
- only enabled sources take part; a disabled source's buffer is frozen and contributes nothing;
- the observations are merged into one list, ordered by `observedAt`, oldest first;
- observations sharing an `observedAt` are ordered by `sourceId`.

System events are a source themselves, so any that are still pending join the same merge. An empty digest ends the tick here.

### Deliver

The digest is delivered as one message.

- **Session idle.** It is sent to the bound session as a normal message.
- **Session busy, `interrupt` enabled.** It is injected as a steering message at the agent's next step. The hand-off is not waited on: once the host accepts it, the digest counts as delivered.
- **Session busy, `interrupt` disabled.** Nothing is sent. A follow-up queued behind a turn in progress would be read long after the observations stopped being useful, so the engine waits for the session to become idle instead, and gives the attempt up at the deadline.

A delivery that does not happen leaves the buffers alone. The same observations are offered again next tick, after compaction and capacity have had another chance to act on them. The buffers are cleared only once a digest has been handed off.
