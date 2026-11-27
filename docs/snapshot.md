# Snapshot

The skill is a folder of ordinary files that the agent edits with ordinary tools. Nothing stops an edit from leaving `config.json` unparseable, and nothing stops the folder itself from being deleted. Perception does not intercept those edits — a skill the agent cannot rewrite would not be a skill — so it keeps a copy of the folder for itself, outside the folder, and falls back to that copy.

The copy is taken whenever a reconcile finishes, so it always records a state that passed. It does two jobs at once:

- **baseline** — the values an illegal edit is reverted to;
- **archive** — the tree a missing folder is rebuilt from, and the copy a new binding deploys into a project.

A snapshot that passed says the folder met the format; it says nothing about whether the scripts work.

It sits in the harness home, at `$DSH_HOME/perception/snapshot` — the directory DSH already keeps sessions and storage in, outside every project. One harness home serves one bound session, so one copy serves every project it is deployed into; the host's skill provider never offers it, the folder never contains its own backup, and removing the folder for any reason leaves the copy intact. It is on disk, so it survives a restart, unlike the buffers.

## What it holds

Everything in the folder. The folder is not a manifest of known files, so perception cannot tell which of the unknown ones a script needs.

- `SKILL.md` and `config.json` are the **authority**: neither is mirrored silently. `config.json` is repaired from the archived copy; `SKILL.md` is rewritten from the text the plugin generates for the current binding, and the archive keeps what was last generated.
- Every source directory, every script, and every other file is the **mirror**: never judged, never repaired, copied only so that a full restore is complete.

The mirror follows the folder rather than an approved list, and an unchanged file is left alone, so the cost is paid when a file is written, not on every pass.

There is one generation, not a history: each pass replaces the copy, so there is never anything older to roll back to. Files only — the buffers are memory and are neither archived nor restored.

The first install has no baseline: the first pass creates the folder from the generated `SKILL.md`, a default `config.json`, and the planner source it ships, then archives what it made. Every later pass compares against the copy the one before it left. Binding deploys the copy into the project's skill folder without waiting for a pass, with `SKILL.md` generated for the session; unbinding removes the folder again.

## Checkpoints

The scopes nest: the whole folder, one file, one part of `config.json`, one field. Which unit a failure costs is the whole of it:

| Failure | Revert scope |
|---|---|
| the folder is gone | the whole folder |
| `SKILL.md` differs from the generated text | the whole file |
| `config.json` is missing or cannot be parsed | the whole file |
| `tickInterval` or `interrupt` has the wrong shape | that field |
| `sources` cannot be read as a keyed list | the whole list |
| a field of an entry with a known `id` has the wrong shape | that field |
| an entry with a new `id` has any invalid field | the entry, dropped |
| a source directory or a script is missing | nothing — it fails at runtime |

> A revert is scoped to the smallest unit that can still be judged. A field holding a value of the wrong shape is repaired alone; a file that cannot be parsed has no field to point at, so it is replaced whole; a list whose keys are unusable is replaced whole. What counts as the right shape is the format described under **Skill**; this chapter only says what happens when it is not met.

The checks are independent except downward: a replaced file ends the check for that file, and a replaced list ends the check of its entries, because whatever replaced them already passed. The two engine settings are independent of each other and of the list, so one of them can fail while the rest of the file stands.

### The whole folder

Only when the folder itself is gone. There is then nothing to compare, so there is no diff and no judgement: the archive is written back as it stands. Anything the agent wrote after the last pass is not in the archive, so a restore returns the folder to its last reconciled state rather than to the moment before the loss. This is the repair inside a binding; a folder removed by an unbind is deployed by the next binding instead.

Every partial loss is repaired at its own scope instead. A deleted `config.json` comes back as a file; a deleted script or source directory stays gone and shows up as a runtime failure of its source, which only the agent can repair.

> Rebuilding the whole folder on a partial loss would be the wrong answer: the agent may be halfway through adding a source, and the tree may be mid-write. The archive is a fallback for a catastrophic loss, not an undo.

### `SKILL.md`

The file is not judged, it is regenerated: when it differs from the text the plugin generates for the current binding, that text is written over it. The instruction describes the behaviour of the plugin version that ships it, so an edited copy would be a manual for a version that is not running, and no edit is ever a candidate for keeping.

The generated text names the bound session, so the archived copy records which session the instruction was written for. A new binding or an upgraded instruction changes the text and reaches the folder the same way, at the next pass.

### `config.json`

The file is judged as a file, then as fields, then as a list, then as entries.

- An invalid value is replaced by the value in the snapshot. A field the snapshot did not have is removed rather than filled in with a default, so the entry reads exactly as it did when it was accepted.
- An entry is new when its `id` does not appear in the snapshot. A new entry has nothing to fall back to, so one invalid field costs the whole entry; its directory is left in place, so a later retry only has to fix the entry.
- Nothing is merged and nothing is inferred: the failing units are replaced and the rest of the file is left as the agent wrote it.

### What is never judged

Scripts and every other file. A script is code the agent is still writing, so a half-finished one is legal: it fails at runtime and the failure is reported as a system event instead of the file being reverted. That is what makes editing with ordinary tools safe — there is no window in which an unfinished edit has to be caught.

### What is accepted without question

The check judges the list it is given, not how it was produced, so two edits are always legal:

- **Removal.** Deleting an entry removes the source, and its buffer goes with it.
- **Rename.** A gone `id` is a removal and an unseen `id` is an addition, so a rename is the two together.

Neither is reversible. The pass accepts the edit and replaces the snapshot without the old entry, so undoing one means writing the entry again.

### Why the list is coarse

Replacing `sources` is the only revert that can discard more than one edit: it drops every change made to the list since the last pass, legal ones included. That is deliberate. The list is read as a set of keys — an element that is not an object has no position, an `id` that is malformed cannot be matched to anything, and a duplicated `id` matches two entries — so when the keys are unusable there is no single entry left to trust.

The loss is not only the edits. A source added since the last pass disappears with its buffer, and the rejection is reported as a system event so the agent knows to redo the edit.

## The new snapshot

What remains is legal by construction and replaces the snapshot, so accepted edits become the values a later edit falls back to, while reverted ones stay at the values accepted before. Every replacement is reported as a system event naming what was written back.

## The folder is not storage

A source directory may hold whatever its script needs; nothing in the format limits its size or its file count, and the snapshot archives all of it. Two kinds of content still do not belong there:

- **Large files.** A static asset occupies the archive for as long as it is there, and a file that changes is copied again on every pass that finds it changed; the cost scales with size.
- **Files that are not part of perception.** A cache, a log, a database, or any data the script could recreate belongs on a path outside the folder, where perception never looks and never archives. A restore exists to bring back a working skill, not to bring back that data.

What is left is the skill itself: the code, the small assets the code reads, and state that only makes sense inside the skill. The planner is that last kind: its plans are meaningful because perception samples them, and its two files are small enough that keeping them costs nothing — so they stay, and a restore brings the plans back.

Nothing enforces this. The folder belongs to the agent, and perception will faithfully archive whatever it finds there; the advice is about what the folder is for, and about cost, not correctness.
