# ADR-0003: PostgreSQL 18 as the source of truth; integrity in the database

- Status: Accepted
- Date: 2026-11-22

## Context
Organization history, tenant isolation and auditability must survive bugs in
application code. PostgreSQL 18 provides a built-in `uuidv7()` function
(verified: migrations run on local PostgreSQL 18.6 with `default: -> { "uuidv7()" }`).

## Decision
- PostgreSQL 18+ is required. Primary keys are UUIDv7 (time-ordered, index-friendly).
- Every tenant-owned row has `enterprise_id`. References between tenant-owned
  rows use **composite foreign keys** `(x_id, enterprise_id) → (id, enterprise_id)`,
  so a row cannot point into another enterprise even if application code is wrong
  (covered by `test/models/governance/integrity_test.rb`).
- Constrained enums via CHECK constraints; partial unique indexes enforce
  "one current occupant per position", "one current solid reporting line",
  "one holding per enterprise", etc.
- Rows are retired, never deleted; temporal tables (`reporting_lines`,
  `position_assignments`, `capability_ownerships`) carry `valid_from/valid_to`
  or `started_at/ended_at`.
- `db/schema.rb` (Ruby format) is the schema source; it round-trips composite
  FKs and partial/NULLS NOT DISTINCT indexes (verified by `db:schema:load` in tests).
- No pgvector, graph database or Kafka until a measured requirement exists.

## Alternatives considered
- `gen_random_uuid()` (v4): works on older PostgreSQL but fragments indexes.
- `structure.sql` + triggers for append-only audit: stronger, but requires a
  matching `pg_dump` in every environment; deferred — append-only is enforced in
  the app and via DB role grants in production (THREAT_MODEL.md).

## Revisit when
Retrieval workloads justify pgvector; audit requirements demand DB-level
immutability triggers; write volume requires partitioning (audit/outbox first).
