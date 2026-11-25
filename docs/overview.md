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
| Scheduled tasks | Purpose is explicit, but the timing and conditions are fixed in advance — not flexible |
| A complete personal agent | Capable, but heavy to build and operate |

## How it works

1. The agent adds or edits **sources** at runtime.
2. A **tick** interval loops over the sources and collects dynamic events.
3. If events have accumulated, they are delivered to the agent — this is what makes activation purposeful.
4. The agent can use a built-in **Planner** source to schedule its own future wake-ups in advance.

## Boundaries

- Perception only makes the agent **aware** of what happened. It does not decide what the agent should look at or handle.
- **Aside from the automatically delivered events, there is only one skill.** Perception performs no other special prompt injection: the system prompt and context compaction rely entirely on DSH's default implementation. A role or persona is therefore set up the ordinary way (via `AGENTS.md` or similar); perception itself carries no such configuration.
- It does not replace the tools, MCP connections, or skills used to deal with an event. A GitHub new-issue source, for example, wakes the agent promptly when an issue appears; it does not decide that the issue must be handled now, and it is not the way the agent reads GitHub.
- **One session only.** Sources can be added, edited, and removed by the agent at runtime. Supporting more than one session would immediately raise concurrent-edit or tenant-isolation problems — which perception deliberately does not attempt to solve. Exactly one bound session (in one workspace) edits the sources and consumes the events they produce.

## Documents

| Document | What it covers |
|---|---|
| [Source](source.md) | ... |
| [Skill](skill.md)| ... |
| [Snapshot](snapshot.md) | ... |
| [Activation](activation.md) | ... |
| [Engine](engine.md) | ... |
