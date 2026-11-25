## Snapshot

A snapshot is a copy of the whole skill. An approved snapshot only means the skill met the format requirements; it does not mean the skill cannot fail at runtime.
Because a snapshot is kept only once it passes, perception keeps its own archived copy of the skill in addition to the one exposed in the workspace for the agent to read and write.

### Skill file layout

```text
perception/
├── SKILL.md
├── config.json
├── example-source-1/
|   ├── compact.js
|   └── poll.js
└── example-source-2/
   ├── compact.js
   └── poll.js
```

### `config.json`

```json
{
  "tickInterval": 2,
  "interrupt": false,
  "sources": [
    {
      "id": "example-source-1",
      "title": "Example source 1",
      "description": "What this source watches, plus any background the agent needs in order to understand its observations.",
      "capacity": 50,
      "enabled": true,
      "compacted": false
    },
    {
      "id": "example-source-2",
      "title": "Example source 2",
      "description": "What this source watches, plus any background the agent needs in order to understand its observations.",
      "capacity": 20,
      "enabled": false,
      "compacted": true
    }
  ]
}
```

### Checkpoints

Checkpoints run before anything is sampled; where they sit in a pass is described under **Activation**. Only two artifacts are checked: `SKILL.md` and `config.json`. The rest of the tree — source directories, scripts, local data — is archived with the snapshot but never validated and never restored on its own. The single exception is the whole directory being gone, which the first subsection below covers.

#### The whole skill is missing

If the skill directory itself is gone, nothing is left to compare against, so the archive is restored in full: `SKILL.md`, `config.json`, every source directory, every script. This is the only case in which anything beyond the two checked files is written back, and it is not a checkpoint — there is no diff, only a restore.

Anything short of that is handled as the rest of this section describes: whichever of the two checked files is missing is restored, and a missing script or source directory stays missing, showing up as a runtime failure of its source that only the agent can repair.

> Restoring the whole tree would be the wrong answer to a partial deletion: the agent may be halfway through adding a source and the tree may be mid-write. The snapshot is a fallback for a catastrophic loss, not an undo.

#### `SKILL.md`

`SKILL.md` must exist and must be identical to the snapshot. Otherwise the file is restored whole.

#### `config.json`

The file is checked in layers, and each layer has its own revert unit:

| Order | Subject | Revert unit | Fails when |
|---|---|---|---|
| 1 | `config.json` | the whole file | it is missing, or is not a JSON object |
| 2 | `tickInterval` | that field | it is not an integer between 1 and 120 |
| 3 | `interrupt` | that field | it is not a boolean |
| 4 | `sources` | the whole list | it is missing or not a list; an element is not an object; an element has no valid `id`; two elements share an `id` |
| 5 | one source entry | the failed field, or the entry itself when its `id` is new | a field's value is invalid |

Layers 2 and 3 are independent of each other and of the list. A failure at layer 4 ends the check for this activation: once the list has been restored there is nothing left for layer 5 to judge, because everything in the restored list was already legal when the snapshot was taken.

Unknown keys are ignored at every layer, so `config.json` can gain a field without making older skills invalid.

#### `id`

An `id` is both the key that identifies a source across snapshots and the name of its directory, so it must be:

- a string matching `^[a-z0-9][a-z0-9_-]*$`, at most 64 characters;
- never `system`, which is reserved for the system source and cannot be declared;
- unique within `sources`;
- immutable: changing an `id` is not an edit but a removal plus an addition, so the old entry counts as deleted and the entry carrying the new `id` counts as new.

A rename that collides with an existing `id` fails layer 4, because the rule is judged on the resulting list.

#### Source entry fields

| Field | Must be | Reverted to |
|---|---|---|
| `title` | non-empty string | snapshot value |
| `description` | non-empty string | snapshot value |
| `capacity` | integer at least 1 | snapshot value |
| `enabled` | boolean | snapshot value |
| `compacted` | boolean | snapshot value |

An entry whose `id` is new has no snapshot value to fall back to, so a single invalid field removes the whole entry.

#### What is accepted without question

The checks judge the resulting list, not how it was produced. Two edits are therefore always accepted:

- **Removal.** Deleting an entry is a legal edit. The source disappears, and with its `id` gone so does its buffer.
- **Rename.** An `id` that no longer appears is a removal, and an unseen `id` is an addition, so a rename is simply the two together.

Neither is recoverable by a checkpoint.

#### Restoring the list is coarse on purpose

Layer 4 is the only revert that can discard more than one edit: it drops every change made to `sources` since the last snapshot, including valid ones. That is deliberate. When the list contradicts itself — an unreadable element, a missing `id`, a duplicate — no single entry can be trusted, so the list as a whole is not worth keeping. The rejection is reported as a system event naming the reason, so the agent knows to redo the edit.

#### After the reverts

The state that remains is by construction legal, and it becomes the new snapshot. Accepted edits therefore become the fallback values for the next activation, while reverted ones stay at their approved values.

Scripts are never checked, so they are never reverted either: a syntax error or a missing script shows up as a runtime failure of that source and can only be fixed by the agent. This is also why a half-finished script edit is safe to leave in place across an activation.
