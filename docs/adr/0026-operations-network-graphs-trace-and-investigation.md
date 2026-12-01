# ADR-0026: Operations Network graph projections, Work Order trace, replay and root-cause investigation

- Status: Accepted
- Date: 2026-11-29
- Deciders: Principal Architect (workstream W10)
- Extends: [ADR-0014](0014-living-world-and-dual-view-architecture.md) (four distinct graphs, no fabricated activity), [ADR-0015](0015-living-world-sse-stream-and-route-splitting.md) (stream, DOM/SVG renderer) · Reads: [ADR-0012](0012-continual-experiential-intelligence.md), [ADR-0019](0019-operational-learning-loop.md), [ADR-0024](0024-organizational-evolution-applied-changes.md)

## Context

Verified facts (repository at `bdfb444` + main merged 2026-11-29):

- The Operations Network (`/world?view=network`) had three tabs. The Work Dependency
  graph drew lifecycle lanes from the first page of `GET /api/v1/work_orders` (parent
  links only); the Interaction graph showed only *active* `agent_interactions` from the
  world projection, which nothing in production creates (GAP C-17.5-02), so it was always
  empty; there was no Experience graph (C-18.2-02), no trace, no replay (C-17.6-02,
  C-18.1-02, M-9.4-01) and no investigation view.
- Persisted records already describe what happened: `work_order_transitions` (append-only),
  outbox events for every run start, prediction receipt, completion and failure,
  approvals and episode recordings (each envelope names its Work Order), `agent_runs`
  per Work Order (the worker records BA → architect → engineer → QA runs), sealed
  `impact_predictions`, experience episodes (QA outcome, verification per criterion,
  prediction assessments, regressions, relations with CEE evidence levels, and since
  ADR-0019 `applied_experience`), lessons with `source_episode_id`, context packets with
  `experience_decision.selected_refs`, and `organization_change_events` (blueprint
  imports, applied/reverted proposals).
- `@xyflow/react` and `elkjs` are named in ADR-0008/0014 but were never installed
  (C-5.2-02). The largest bounded graph here is 500 nodes.

Engineering judgment: every graph element must be a projection of one of those records,
built server-side (one authorization path, no client-side derivation of state), and the
UI must say what each relation proves — an ordering of runs is not a message, a lesson
in a context packet is not proof it helped, and a hypothesis is not a cause.

## Decision

### 1. Read-only `OperationsNetwork` context and endpoints

`app/models/operations_network/` (no tables), `OperationsNetworkPolicy#show?` =
`any_access?`, and every query goes through the owning contexts' policy scopes
(`WorkOrderPolicy`, `AgentRunPolicy`, `EpisodePolicy`, `LessonPolicy`; predictions via
visible runs). Detail endpoints return 404 for invisible Work Orders. All are `GET`,
under `/api/v1/operations/`, declared in the OpenAPI document:

| Endpoint | Nodes | Edges (source record) | Bound |
|---|---|---|---|
| `work_graph` | Work Orders (+ requesting companies) | `parent_of` (parent_work_order_id), `blocks`/`informs` (declared `dependencies`), `requested` (requesting_company_id) | `limit` ≤ 500 most recently updated, or BFS from `root` up to `depth` ≤ 5 |
| `interaction_graph` | agents, companies | `handoff`/`review`/`consultation`/`escalation` (agent_interactions), `ran_after` (consecutive runs by different agents on one Work Order), `verified` (production episode `outcome.verified_by` → authors), `cross_company_request` | `limit` ≤ 1000 most recent merged edges; ≤ 2000 runs/interactions, ≤ 500 episodes scanned; `since`/`until` |
| `experience_graph` | episodes, lessons, Work Orders, predictions | `episode_of`, `distilled_into`, `retrieved_for` (context packet selected_refs), `supplied_to` (episode `applied_experience`), `predicted_for`, `supersedes`, `assessed_in` (assessment counts) | `limit` ≤ 500 nodes; ≤ 500 retrieving runs |
| `work_orders/{key}/trace` | — | ordered entries: transitions, outbox events of the Work Order, its runs, approvals and episodes (minus `work_order.state_changed`, which repeats a transition), run cancellations | ≤ 1000 entries |
| `work_orders/{key}/investigation` | — | outcome transition, unsuccessful runs (failure from result payload or the `agent_run.failed` event), sealed predictions, per-episode verification, assessments, regressions, relations, evidence | ≤ 20 episodes |
| `organization_changes` | — | change events, oldest first, by date range / company | paginated, ≤ 500 per page |

Repeated observations of the same (type, source, target) merge into one edge with
`count`, latest `occurred_at` and up to 25 evidence references. Every edge lists the
records it came from; `truncated` reports any limit that dropped records.

### 2. Honest semantics

- `ran_after` is labelled "order observed; no message recorded"; `retrieved_for`
  "retrieval, not proof of use"; `supplied_to` "a count, not a cause".
- Evidence levels (`observation`, `hypothesis`, `supported`, `refuted`, `inconclusive`)
  and lesson statuses are copied as recorded. The investigation's only causal flag,
  `causal_support_recorded`, is true only if an episode recorded `supported_cause_of`
  at level `supported` (which `checkEpisode` already requires tool evidence for). The UI
  groups relations by recorded level and states when no supported cause exists.
- Trace liveness reuses the Living World rule: an active run whose latest evidence is
  older than `staleness_threshold_seconds` (default 120) is `stale`; no runs is
  `no_activity_recorded`. The QA verdict is the latest episode's recorded outcome or
  `null`; the transition reason is shown verbatim, never parsed.

### 3. Live updates and replay

- The trace re-fetches whenever the world projection's `stream_cursor` (latest outbox
  event id, pushed by the existing SSE stream) changes, and polls every 15 s while the
  Work Order is not terminal. No new stream endpoint.
- Each trace entry carries `work_order_state` after that step (replayed from the
  transitions on the server); the client steps through entries and derives run statuses
  only from run events up to the step. Organization history replays the change events of
  a date range the same way.

### 4. Rendering: dependency-free SVG, not React Flow/ELK

A deterministic layered layout (`layoutGraph`: breadth-first layers from sources, cycles
cut at first revisit; fixed columns per node type for the experience graph) rendered as
SVG inside a scrollable viewport: pan by scrolling or dragging, zoom buttons, focus mode
(selected node + direct neighbours), node/relation-type filters and search highlighting.
The SVG is a pointer overview (`role="img"` with a summary); a node list (buttons), a node
inspector with Work Order/agent links and a relations table carry the same information for
keyboard and screen-reader users. Graphs are bounded server-side (default 200 nodes /
300 edges), so DOM size stays in the range ADR-0015 measured; no dependency was added.

## Alternatives considered

- **React Flow + ELK.js (ADR-0008 plan):** richer interaction, but ~200 kB+ of new
  dependencies and an asynchronous layout worker for graphs of at most a few hundred
  bounded nodes; it would not remove a measured bottleneck and still needs the accessible
  list. Revisit conditions below.
- **Client-side graphs from existing list endpoints:** repeats authorization logic and
  derivation in the browser and cannot see runs, episodes and predictions in one query.
- **New edge tables (graph store):** C-11.6-02; the episode JSONB and existing foreign
  keys answer every current query; an edge table would duplicate history.
- **Replay endpoint over the whole outbox by time range:** the per-Work-Order trace and
  the organization change history cover the stated needs without exposing every
  enterprise event to company-scoped principals.
- **Parsing the QA verdict from the transition reason:** free text; the episode outcome
  is the structured record.

## Consequences

- C-18.2-02 (Experience graph), C-17.6-02 / M-9.4-01 (per-Work-Order replay and history),
  C-18.1-02 (pan/zoom, focus, replay) and C-11.6-01 (graph queryable through the product)
  are implemented; C-17.5-02 stays open (nothing creates `agent_interactions`), but the
  interaction graph now shows run order and verifications, labelled as such.
- The trace and investigation query outbox events by `aggregate_id`, which has no index;
  acceptable at current volumes, add `(enterprise_id, aggregate_id)` if traces slow down.
- Company-scoped principals see organization changes of their companies' units,
  positions and proposals (including changes applied by those proposals); changes to
  other subject types made outside a proposal need enterprise-wide visibility.
- Not yet measured in a real browser at 347 agents (jsdom tests only); the bounded sizes
  above are the safeguard.

## Revisit when

- Users need free-form node dragging, minimaps or graphs above the 500-node bound — then
  re-evaluate React Flow/ELK (record bundle cost and accessibility parity).
- Outbox volume makes trace queries slow — add the aggregate index or a per-Work-Order
  event column.
- A producer of `agent_interactions` lands — the interaction graph then shows recorded
  handoffs without change.

## Amendment (2026-11-29, QA1 review): dependency edges come from `work_order_dependencies`

Decision 1 drew `blocks`/`informs` from the declared `work_orders.dependencies` input,
which ADR-0025 §5 (merged the same day) made non-authoritative ("captured input, not
read"). The work graph therefore hid recorded edges and showed edges nobody recorded
(QA1, `qa1_work_graph_dependencies_test.rb`), contrary to ADR-0014. It now reads only
active `work_order_dependencies` edges between included Work Orders (evidence
`record_type: work_order_dependency`, the edge id and `created_at`); the root traversal
follows those edges in both directions; retired edges are not drawn.

## Amendment (2026-12-01): a producer of `agent_interactions`

The workflow worker now reports the interactions the software slice performs, after the
runs are completed: the BA's requirements analysis to the Architect and to the Engineer,
the Architect's plan to the Engineer (`handoff`), and the Engineer's revision to
independent QA (`review`). `POST /api/v1/agent_runs/{id}/interactions` names the consuming
run in the path and the source run in the body. `Execution::InteractionRecorder` records
an interaction only when the evidence matches:
- the source run completed;
- both runs belong to the same Work Order and to different agents;
- the consumer was not queued or cancelled;
- `artifact_digests` includes the source run's recorded `execution_metadata_digest`.

Each interaction stores both run ids and the digests. The migration
`20261201300001` adds the run columns with composite foreign keys. Recording writes an
`agent_interaction.recorded` outbox event, which becomes `started_event_id`, and an
audit event. Only workflow-worker service principals may record, which matches
heartbeats. A person never records collaboration that a run did not perform.
Replays are idempotent, and a different report for the same runs and kind is refused.
`started_at` is when the source output existed. `ended_at` is when the consumer ended,
and is closed by run completion or cancellation.

Consultation and escalation have no producer and are refused rather than recorded
without evidence. Interactions are reported after the slice, so the Living World does not
show them as active while the runs execute. Showing that requires reporting
at the handoff moment inside the slice. Tested in `agent_interactions_api_test.rb`
and in the worker's `activities.test.ts`, which uses the fake core-api. Not live verified.

Two limits remain (QA2 review, 2026-12-01; behaviour unchanged). The evidence is the
source run's `execution_metadata_digest`, which every principal that can view that run can
read, so a matching digest proves that the reporter could read the source run, not that its
output was passed to the consumer. And `AgentRunPolicy#interactions?` admits any service
principal with manage rights on the run's company, not only workflow-worker tokens, so "only
workflow-worker service principals may record" holds by how service tokens are provisioned,
not by the policy.
