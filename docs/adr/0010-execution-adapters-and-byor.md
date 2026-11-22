# ADR-0010: Separate model execution from agent sessions; Bring Your Own Runner

- Status: Proposed (contracts defined; implementation in Milestone 4)
- Date: 2026-11-22

## Context
AEOS must support API models and complete coding-agent clients (Claude Code,
Codex CLI, others) including user-owned subscription logins where provider terms
allow — without extracting tokens or misrepresenting subscription access.

## Decision
- Two contracts: `model_execution` (direct model calls) and `agent_session`
  (an agent operating on a workspace). Each backend publishes a capability
  descriptor (`schemas/execution/execution-backend.v1.schema.json`) whose
  `availability.status` is `unverified` until claims are backed by evidence.
- BYOR: a local runner registers with the control plane, advertises verified
  capabilities, receives approved Work Orders, runs the official client in an
  isolated git worktree, streams structured events, and reports artifacts and
  usage. Credentials stay at `runner_local`; the control plane never copies them.
- `terms.unattended_use` must be `permitted` (with source URLs) before a backend
  is used for unattended dispatch.
- Portable state: requirements, patches, artifacts, test results and summaries
  are owned by AEOS; handoffs between backends use explicit handoff packages.

Evidence so far: local `claude --help` (2.1.311) shows headless print mode,
`stream-json` input/output, session resume, model selection, permission modes,
tool allow-lists, JSON-schema output and a budget cap. The local Codex CLI install
is broken (missing platform binary) and is unverified.

## Revisit when
Provider terms or official CLIs change; a provider offers an official
server-to-server agent API.
