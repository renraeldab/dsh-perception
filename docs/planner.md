# Planner

Planner is a source that ships with the skill. It gives the agent a place to write down when it wants to be woken, and returns the entries whose time has come as observations, like any other source returning what it found. There is no planner tool and no prompt text of its own: `plans.json` is an ordinary file the agent edits, and the format is described in the instruction.

## The files

```text
planner/
├── poll.js      compares each plan with the clock
├── plans.json   the list the agent writes
└── fired.json   the marks, keyed by plan id
```

- `plans.json` belongs to the agent. The script only reads it.
- `fired.json` belongs to the script. It records, per plan id, the `at` that has fired, so a plan is not returned twice.
- Both files sit in the planner folder, so the snapshot archives them with the rest of the skill and a full restore brings the plans back.
- Its observations are buffered like any source's, so a burst of overdue plans is bounded by `capacity`.
- The first install creates the three files and declares the source in `config.json`; the page then lists it like any other source.

The files are JSON rather than a database because the agent must read and edit them with the tools it already has, and the script needs one parse per sample. The script writes `fired.json` only when a plan fires or a mark is dropped, so a normal sample is a read, not a write.

## A plan

```json
{
  "plans": [
    {
      "id": "morning-review",
      "at": "2026-11-28T09:00:00+08:00",
      "note": "Review the open issues."
    }
  ]
}
```

- `id` — unique and stable within the file. A fired mark is keyed by it.
- `at` — an ISO 8601 time with an explicit offset, compared with the host clock.
- `note` — what the agent wants to see when the plan fires, handed back unchanged.

Each due plan becomes one observation whose `body` is the plan object, so the message carries the id, the planned time, and the note. `observedAt` is when the sample ran, not the planned time; when a plan is late, the two times show it.

## Firing

A plan is due when `at` has passed and no mark records that `id` at that `at`. The script returns every due plan and writes the mark in the same pass.

- **A fired plan is not removed.** Firing says the time has come, not that the work is done, so the list stays the agent's todo; the agent removes the plan when it is done. The marks say what has fired, and the messages are the history.
- **Editing `at` re-arms a plan.** The mark holds the old time, so the plan is new again at the new time. Editing only the note does not re-fire it.
- **A mark whose plan is gone is dropped** at the next sample, which keeps `fired.json` as small as the plan list.
- **`plans.json` is never rewritten by the script**, so an edit by the agent and a firing cannot overwrite each other.

A file the script cannot parse is a failed sample, like any other source failure: the failure is reported and the plans wait until it is fixed.

## Timing

Planner is a schedule, not an alarm clock.

- The script runs at the sampling of each activation. A plan due at T is returned by the first sample at or after T, so the wait is bounded by the loop's period — `tickInterval` plus the pass — and the message then follows the delivery rules of any observation: at the end of that activation, or later while the session is busy and `interrupt` is off.
- The unit is a minute. The smallest `tickInterval` is 1, so seconds in `at` are legal but do not survive the rhythm of the loop.
- The agent can shorten `tickInterval` to tighten the window, but nothing makes the message arrive at `at` itself.
- A plan whose time passed while the engine was off fires at the next sample, with `at` and `observedAt` showing the gap.

> Planner does not replace the shell's Automation tasks. A task starts at the time the user set; a plan is noticed at the next sample, so it is always later, and the delay grows with the interval and with how busy the session is. The plan exists because the agent schedules itself, not because the user needs a precise start; a second scheduler would only duplicate delivery for an accuracy the loop cannot deliver.

## Repeating

The format has no repeat field. A recurring reminder is the agent's own construction: more entries, or a change to `poll.js` that computes the next time. The page offers no schedule editor, so daily, weekly, or custom rules never have to be modelled here — the agent writes the code it needs.
