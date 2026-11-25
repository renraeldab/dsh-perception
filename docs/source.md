# Source

One observation point, identified by an `id` that is unique within the skill and never changes.

## Observation

An observation is a change or an increment, not a complete state. For an IM source, an observation is the newly received message, not the whole conversation history.

- `sourceId`: the id of the source that produced it.
- `compacted`: whether it has been compacted.
- `observedAt`: the time the sample actually obtained the data, not the time the data itself was created or updated.
- `body`: any value; no type or content is enforced.

> `body` is not bounded. Keeping it from growing too large is the responsibility of the source implementation.

## `buffer`

A bounded queue of observations that have not been delivered (in fact not strictly a queue).

- Observations are ordered by when they were observed.
- Each activation samples the source and appends the observations it returns.
- If compaction is enabled for the source, observations that are not yet marked as compacted are compacted.
- If capacity is exceeded, the oldest observations are evicted and a system event reports it.
- A delivery clears the whole buffer, never a part of it, and only once the digest has been handed off. A delivery that does not happen leaves the buffer intact.
- A disabled source's buffer is frozen: it is neither sampled nor delivered, so its contents wait until the source is enabled again.

> If the total number of sources is very large and each buffer is full, the agent sees a very large number of observations in one delivery. Managing that exposure is the agent's own responsibility.

### `compact`

The code lives in the source's `compact` script in the skill folder. A missing script is an error.

1. Scan from oldest to newest for a contiguous run of observations that are not yet compacted.
2. Feed the run to the script; the script returns the compacted run.
3. Write the returned run back in its place.
4. Repeat until every observation in the buffer is compacted.

> Compaction is unconstrained: it may trim the body of a single observation or merge a group of observations into one.

### `sample`

The main code lives in the source's `poll` script in the skill folder. A missing script is an error. The script runs as its own process, receives no input, and writes its result to stdout as JSON. Being a separate process is what lets many sources be sampled at once and what lets a stuck sample be killed.

1. Run the script with no arguments; it outputs a set of new observations.
2. The new observations enter the buffer, which may now exceed capacity.
3. If compaction is enabled for the source, compact.
4. Check capacity again; if it is still exceeded, drop the oldest observations until the buffer is within capacity and emit a system event.
5. Any error that terminates the sample is captured as a system event.

> A poll script is expected to return within one tick interval. It observes; it does not do the work. A script that trains a model, holds a socket open, or otherwise runs for minutes should be started as its own process, with the poll script reading its progress from logs, files, or a status endpoint. Long-running work of that kind is not perception's responsibility.

### Other attributes

- `id`: a unique, immutable identifier, used as the name of the source's directory. Changing it is treated as a removal plus an addition.
- `title`: the name shown in the UI.
- `description`: a description of the source or of the background around it, in one or two sentences.
- `capacity`: the maximum number of observations.
- `enabled`: whether the source is enabled.
- `compacted`: whether compaction is enabled.

> The core derives the `compact` and `poll` script paths from the source `id` and the skill's file layout rules.
