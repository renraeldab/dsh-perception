# Skill

For the agent, perception is one DSH skill and nothing else. The skill is the whole interface: the agent reads it with the tools it already has, and the observations arrive as ordinary messages. There is no perception tool, no MCP connection, and no prompt text of its own.

Perception serves one main agent: it is bound to that agent's session, and subagents are not a second audience for it.

## What the agent sees

- **A catalog entry.** The skill appears in the standard skill catalog like any other, described by its frontmatter. Nothing is injected until the agent loads it.
- **An instruction.** Loading it returns `SKILL.md`, which explains the format and the workflow.
- **Messages.** Observations are delivered as normal messages, or as steering messages while the session is busy. They are not a tool result and require no call.

## Layout

```text
perception/
├── SKILL.md
├── config.json
└── planner/
    ├── poll.js
    ├── plans.json
    └── fired.json
```

- The directory is named after the skill and sits at `<projectRoot>/.dsh/skills`, the skill root DSH already scans. The project root is the closest directory at or above the workspace's main directory that contains `.git`, or that main directory itself when none does. The main directory is the first directory of the workspace's default environment, where new sessions of the workspace start. Perception deploys the folder there when a binding is made or restored and removes it when the binding is dropped; the host's skill provider discovers it, so no registration is involved. The copy it is deployed from lives in the harness home (see **Snapshot**), so the project holds only the copy in use. A skill root belongs to the project root rather than to a session, so every session that resolves it sees the entry; the body says which one it is for.
- `SKILL.md` is the instruction; the next section covers it.
- `config.json` is the state: the engine settings and the list of sources.
- `<source-id>/` is one source. `poll.js` inside it is its code; the directory may hold anything else the script needs, and perception reads nothing there but `poll.js`. `planner/` is the source that ships; its other two files are the planner's own (see **Planner**).

## `SKILL.md`

The file follows the standard skill format: YAML frontmatter, then a body.

- The frontmatter carries `name` and `description`. Those two fields are how the agent decides whether perception is relevant, so the description states what perception does and when to load it.
- The body is the agent's manual, and it must be enough on its own to add a source without reading anything else:

  | Section | Content |
  |---|---|
  | Bound session | the session perception is bound to, and how to check whether that is you |
  | What this is | perception as a notification layer, and that observations arrive as messages |
  | Format | the layout, and every field in `config.json` |
  | Adding a source | create the directory, write `poll.js`, add the entry |
  | The `poll` contract | no input, JSON on stdout, one tick, observations not state |
  | Planner | the shipped source, its files, the plan format, and that a fired plan stays until it is removed |
  | System events | the reserved `system` source, its `content` and `fromUser`, and that these records are perception's own |
  | Receiving | what a delivered message means, and that acting on it is the agent's decision |

- The `system` section is what lets the agent read a digest without asking where each record came from: those records describe what perception did, what it failed to do, and what was changed about it, and `fromUser` separates the user's actions from perception's own. It is a source only in the digest; there is nothing in the folder to create, edit, or switch off.
- The body carries no setting the agent can change: no tick interval, no source list, no capacity. Those live in `config.json`, which is the agent's to read and write. The bound session id is the one fact the body states, because binding is the user's act, performed before the engine can start, and it has no place in a file the agent edits.
- The same section gives the check: `$DSH_SESSION_ID` in a shell. A reader whose id differs learns that the observations are delivered elsewhere — which is what another session in the same project needs to know before it touches the sources.
- The file is generated from the plugin's own copy with the bound id filled in, so an edit to it is not a change to be judged but a drift to be corrected: the next activation rewrites it. The same regeneration carries a new instruction or binding into the folder without touching the agent's sources.

## `config.json`

```json
{
  "tickInterval": 2,
  "interrupt": false,
  "sources": [
    {
      "id": "planner",
      "title": "Planner",
      "description": "The agent's own schedule; plans are in planner/plans.json.",
      "capacity": 20,
      "enabled": true
    }
  ]
}
```

### Engine settings

| Field | Must be | Default |
|---|---|---|
| `tickInterval` | an integer from 1 to 120, in minutes | 2 |
| `interrupt` | a boolean | `false` |

### A source entry

| Field | Must be | Default |
|---|---|---|
| `id` | a string matching `^[a-z0-9][a-z0-9_-]*$`, at most 64 characters | required |
| `title` | a non-empty string | required |
| `description` | a non-empty string | required |
| `capacity` | an integer of at least 1 | 20 |
| `enabled` | a boolean | `true` |

- An `id` is both the key that identifies a source across activations and the name of its directory, so it is immutable: changing it is a removal plus an addition.
- `system` is reserved for the source that carries system events and cannot be declared.
- Two entries sharing an `id` make the list ambiguous, so the list as a whole is rejected rather than one entry chosen.
- Unknown keys are ignored, so the file can gain a field without making older skills invalid.
- An entry does not require its script to exist. A missing or broken `poll.js` is a runtime failure of that source, reported as a system event, not an invalid entry.

## Editing

The agent edits files. One pass of the loop makes an edit real:

1. Write `config.json`, create `<id>/poll.js`, or change either.
2. The next activation judges the result: a legal entry starts being sampled, an illegal field is reverted to its last accepted value, and a new entry with an illegal field is dropped whole.
3. Observations produced by a source that just started appear in the same activation's delivery.

`SKILL.md` is the exception, and it is not a judgement: whatever the agent writes there is replaced by the generated copy at the next activation.

> A half-finished script is safe to leave in place across an activation. Scripts are never checked, so an edit that is not yet valid fails at runtime, and the failure is reported rather than reverting the file.
