# Overview

## Goal

Give a single DSH session the ability to activate itself **meaningfully and flexibly**, at low cost — close to what a personal agent provides.

Perception is a **notification layer**, not a content channel. It watches a set of sources and tells the bound session *that something happened*, so the agent can decide whether and when to act.

## The gap it fills

| Approach | Limitation |
|---|---|
| Plain agent | Only responds after the user sends a message |
| Channel integrations (WhatsApp, etc.) | Lets the user reach the agent elsewhere, but still requires user-initiated messages |
| Pure heartbeat wake-ups | Wakes on a timer whether or not anything happened; the agent still has to scan checklists to find work |
| Scheduled tasks | The user fixes the time and condition in advance; the agent cannot schedule itself |
| A complete personal agent | Capable, but heavy to build and operate |

## How it works

1. The agent adds or edits **sources** at runtime. A source is a directory in the skill folder with a `poll` script, and its observations are buffered until delivery.
2. An **activation** loop reconciles the skill, samples every enabled source, and builds one message from what the buffers hold. Activations run every `tickInterval` (default 2 minutes).
3. That message is handed to the bound session — only when there is something to say, which is what makes the wake-up purposeful.
4. The agent can use the shipped **Planner** source to schedule its own future wake-ups.

## Boundaries

- Perception only makes the agent **aware** of what happened. It does not decide what the agent should look at or handle.
- **Aside from the delivered messages, the whole interface is one skill.** There is no perception tool, no prompt injection, and no MCP connection; the system prompt and context compaction are entirely DSH's own. A role or persona is set up the ordinary way (via `AGENTS.md` or similar); perception carries no such configuration.
- It does not replace the tools, MCP connections, or skills used to deal with an event. A GitHub new-issue source, for example, wakes the agent promptly when an issue appears; it does not decide that the issue must be handled now, and it is not the way the agent reads GitHub.
- **One session only.** Sources can be added, edited, and removed by the agent at runtime. Supporting more than one session would immediately raise concurrent-edit or tenant-isolation problems — which perception deliberately does not attempt to solve. Exactly one bound session (in one workspace) edits the sources and consumes the events they produce.

## Documents

| Document | What it covers |
|---|---|
| [Source](source.md) | the observation, its bounded buffer, the sample, and the `poll` contract |
| [Skill](skill.md) | the folder, `SKILL.md`, `config.json`, and the bound session |
| [Snapshot](snapshot.md) | the copy perception keeps, what it repairs, and where it lives |
| [Activation](activation.md) | reconcile, sample, and deliver: what one iteration does |
| [UI](ui.md) | the binding, the engine switch, the sources, and how requests wait |
| [System event](system-event.md) | perception's own log, delivered as the reserved `system` source |
| [Engine](engine.md) | the state machine, the tick, the binding, and how a page request lands |
| [Planner](planner.md) | the shipped source that turns the agent's schedule into observations |
