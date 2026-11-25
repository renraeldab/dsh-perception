# Activation

Perception runs an activation loop: each iteration is one activation — reconcile the live skill against the snapshot, sample every enabled source at once, deliver what the buffers hold. Activations do not overlap: the loop waits one `tickInterval` (default 2 minutes) after an activation begins sampling before starting the next, so a slow activation pushes the schedule instead of stacking on it. That span sets the deadline — a sample still running at it is cancelled, and a delivery still waiting at it is abandoned. The states and transitions behind that timing are under **Perception engine**.

The first two steps belong to other chapters — **Snapshot** decides what a reconcile repairs, **Source** defines a sample and its buffer. This chapter covers how the three are wired together, and delivery, which has no chapter of its own.

## Reconcile

The live skill is reconciled against the snapshot before anything runs: what fails is repaired, the instruction is regenerated, and the result becomes the snapshot the next activation compares with. How far a repair reaches is under **Snapshot**.

Two consequences carry into the rest of the activation:

- Sampling sees the list that survived, so a source removed in the edit is not sampled, and its buffer is discarded with it.
- A source added in the edit is sampled in this same activation, so its first observations can arrive in this activation's message.

From here to the end of the activation, sampling and delivery both use the list reconcile left behind.

## Sample

Every enabled source is sampled once, concurrently, each by its own `<id>/poll.js` process. Sources do not wait for one another: a failing or slow script neither blocks nor delays the rest, and each sample appends only to its own buffer. The script contract, the append, and the capacity drop are under **Source**.

Sampling always ends. A sample still running when the deadline arrives is cancelled: its process is killed, whatever it printed is discarded, and the source contributes nothing to this activation. That is a failed sample like any other — reported as a system event and repaired only by the agent — and the next activation starts the source again from scratch.

## Deliver

### The digest

Once sampling has settled, perception builds one message from what the buffers hold. That message is the digest: every observation held in the buffers of the sources that were enabled for this activation, plus any pending system events. It is the only thing perception ever puts into the conversation. System events are a source themselves, so they join the same merge and the same message, and a digest can consist of nothing but them.

The observations are merged into one list, oldest first by `observedAt`, ties broken by `sourceId`. The message therefore reads in the order things were observed, not in the order the samples finished. A disabled source contributes nothing: its buffer is frozen and waits.

When there is nothing to merge, no message is sent and the activation ends there.

The digest is a view, not a drain: building it consumes nothing.

Each observation remains attributable: the message names its source and the time it was observed. Its exact layout is fixed by perception and described in the instruction, so the agent learns it once and recognizes it in every later message.

### Idle and busy

Where the digest goes depends on whether the bound session is idle, and on `interrupt`.

| Session | `interrupt` | What happens |
|---|---|---|
| idle | either | the digest is sent as a normal message |
| busy | `true` | the digest is injected as a steering message at the agent's next step |
| busy | `false` | nothing is sent; the activation waits for the session to become idle, until the deadline |

A normal message handed to a busy session would queue behind the turn in progress and be read when that turn ends — by then the observations may be stale and the agent's context has moved on. Perception does not queue one. It waits for idle instead, and gives up when the wait reaches the deadline.

`interrupt` trades that staleness for immediacy: the digest arrives at the next step of the running turn, while the work it describes is still current. The trade is real — a steering message can redirect a plan — which is why it is a setting, and off by default.

### Hand-off

Delivery is a hand-off, not a read. The host accepting the message as the session's next input, or accepting the steering injection, is the moment the digest counts as delivered. From then on it is out of perception's hands: the agent may act on it, defer it, or ignore it, and perception does not track which.

Only after that hand-off are the buffers cleared — every buffer that fed the digest, in full. No partial clear, and nothing kept back for a retry that has already happened.

### When it is not delivered

A delivery that does not happen leaves every buffer exactly as it was. That covers both the wait running out and the host refusing an injection. The activation ends, and the next one builds its digest from the same observations, one interval older — capacity may have pushed the oldest of them out in the meantime. Nothing is reported for a skipped delivery; the observations are their own report.
