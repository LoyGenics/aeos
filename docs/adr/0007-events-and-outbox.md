# ADR-0007: Integration events via a transactional outbox

- Status: Accepted (relay deferred until the first consumer)
- Date: 2026-11-22

## Context
Business transactions must produce operational events reliably (activity
network, workflows, research traces) without dual-write inconsistencies.

## Decision
- Every integration event uses the envelope `events/envelope.v1.schema.json`
  (event_id = idempotency key, event_type, schema_version, occurred_at,
  enterprise/company/work-order context, correlation/causation ids, actor,
  subject, data) and a per-type payload schema.
- `Governance::Events.publish!` validates and writes to `outbox_events` in the
  same database transaction as the state change.
- A relay (Active Job or a Temporal activity) will publish unpublished rows and
  set `published_at` once a consumer exists (M3/M6). Consumers must deduplicate
  on `event_id`.
- Activity streams to the browser will use SSE backed by stored events so clients
  can replay after reconnecting (M6).
- Telemetry and events must not contain prompt content or secrets.

## Alternatives considered
- Kafka/NATS now: no consumer yet; adds operations burden without benefit.
- Publishing from `after_commit` callbacks: loses events on crashes between commit and publish.

## Revisit when
Event throughput or fan-out exceeds what a PostgreSQL-backed relay handles
comfortably (measure first).
