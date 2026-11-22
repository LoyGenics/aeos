---
name: requirements-analysis
description: Turns a customer or internal request into unambiguous, testable requirements and acceptance criteria before any technical work starts. Use when a Work Order is in draft or clarifying, or when a request is vague, incomplete or missing measurable acceptance criteria.
---

# Requirements analysis

Produce an `aeos.requirements-analysis/v1` document (JSON) that architecture,
engineering and independent QA can act on without guessing.

## Workflow

1. **Restate the request** in one or two sentences (`request_summary`) and the
   boundary of the work (`scope`).
2. **Find ambiguity before solving anything.** For every term that could be
   read two ways, every missing quantity (how many, how fast, which users,
   which data), and every unstated failure behaviour, write an entry in
   `open_questions`. Mark it `blocking: true` if execution cannot start
   without the answer.
3. **Ask the requester** the blocking questions and record each `answer`.
   Do not invent answers. If a reasonable default is acceptable, record it under
   `assumptions` and set `blocking: false`.
4. **Write requirements** (`REQ-n`): one testable statement each, with
   `priority` (`must` / `should` / `could`) and `source`.
5. **Write acceptance criteria** (`AC-n`): each references the requirement ids
   it proves and states the concrete `verification.evidence` QA will inspect
   (a test, a command output, a measurement). Every `must` requirement needs at
   least one criterion.
6. **List constraints and out-of-scope items** explicitly so nobody "helpfully"
   expands the work.
7. **Self-check** with the rules below, then hand off.

## Rules the evaluator enforces

- The document validates against `aeos.requirements-analysis/v1`.
- Every `must` requirement is covered by at least one acceptance criterion.
- Acceptance criteria only reference requirement ids that exist.
- No acceptance criterion relies on unmeasurable words such as "fast",
  "user-friendly", "intuitive", "robust", "as appropriate", "etc." — replace
  them with numbers, named behaviours or examples.
- No blocking question is left unanswered.

## Output example

See [references/output-example.json](references/output-example.json).
