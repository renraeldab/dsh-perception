# Source

An observation point, identified by an `id` that is unique within the skill and never changes. A source owns a bounded buffer of observations and one way of collecting new ones; its remaining attributes are settings.

## Observation

An observation is the unit a source produces, not something a source holds as an attribute. A source produces them one sample at a time, and its buffer keeps the ones not yet delivered.

An observation is a change or an increment, not a complete state. For an IM source, an observation is the newly received message, not the whole conversation history.

- `sourceId`: the id of the source that produced it.
- `observedAt`: the time the sample actually obtained the data, not the time the data itself was created or updated.
- `body`: any value; no type, content, or length is enforced.

## Buffer

A bounded FIFO queue of observations that have not been delivered.

- Observations are ordered by when they were observed, oldest first.
- Each sample appends the observations it returns, and the append is atomic: a sample contributes all of its observations or none of them.
- If an append pushes the buffer past `capacity`, the oldest observations are dropped until it is within capacity, and the drop is reported as a system event.
- A delivery clears the whole buffer, never a part of it, and only once the digest has been handed off. A delivery that does not happen leaves the buffer intact.
- A disabled source's buffer is frozen: it is neither sampled nor delivered, so its contents wait until the source is enabled again.

> There is no compaction. `capacity` counts observations and says nothing about their size, and `body` imposes no length of its own, so how large a delivery becomes is decided entirely by what the sources produce. Keeping it affordable is the agent's responsibility: it can raise a source's `capacity`, shorten the tick interval, or return fewer and smaller observations from `poll`. When many sources are full at once, the digest is as large as all of them together.

## Sample

The code lives in the source's `poll` script in the skill folder. A missing script is an error. The script runs as its own process, receives no input, and writes its result to stdout as JSON. Being a separate process is what lets many sources be sampled at once and what lets a stuck sample be killed.

A sample runs the script, takes the observations it printed, and appends them to the buffer; capacity may then drop the oldest. A sample that fails, is killed, or returns anything other than a set of observations contributes nothing and is captured as a system event.

> A poll script is expected to return within one tick interval. It observes; it does not do the work. A script that trains a model, holds a socket open, or otherwise runs for minutes should be started as its own process, with the poll script reading its progress from logs, files, or a status endpoint. Long-running work of that kind is not perception's responsibility.

> The core derives the `poll` script path from the source `id` and the skill's file layout rules.

## Other attributes

- `id`: a unique, immutable identifier, used as the name of the source's directory. Changing it is treated as a removal plus an addition.
- `title`: the name shown in the UI.
- `description`: a description of the source or of the background around it, in one or two sentences.
- `capacity`: the maximum number of observations, 20 by default.
- `enabled`: whether the source is enabled.
