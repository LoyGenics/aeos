# ADR-0005: Language-neutral contracts with enforced conformance

- Status: Accepted
- Date: 2026-11-22

## Context
Ruby (control plane), TypeScript (UI, agent runtime, workflows) and later
Python/Rust workers must agree on API shapes, events, Work Orders and backend
capability descriptors without hand-maintained duplicates.

## Decision
- `packages/contracts` is the single source of truth:
  - `openapi/core-api.v1.yaml` — OpenAPI 3.1 for the HTTP API.
  - `schemas/**/*.schema.json` — JSON Schema 2020-12 (blueprint, role catalog,
    event envelope + per-event payloads, Work Order, execution backend).
  - `schemas/work/work-order-lifecycle.v1.json` — the Work Order state machine as data.
- Enforcement:
  - Rails integration tests run through `openapi_first` (4.4.0) observing
    `Rails.application`: every request/response is validated, undeclared
    statuses fail, and coverage of declared responses must be 100%.
  - Rails validates blueprints, role catalogs and every outbox event with
    `json_schemer` (2.5.0) against the same files; an event type without a schema
    cannot be published.
  - `@aeos/contracts` tests (Vitest + Ajv 2020 strict) compile every schema,
    validate examples (and reject invalid ones), validate org data files, and
    check lifecycle reachability.
  - manager-web generates its API types from the OpenAPI file
    (`openapi-typescript`) and CI fails on drift (`check:api`).
- Versioning: schema files carry the major version in their name/`$id`;
  breaking changes create a new version file; additive changes only add
  optional fields.

## Alternatives considered
- Zod-first (TS) contracts: excellent DX in TS, but not language-neutral.
- Protobuf/gRPC: strong typing, but poor fit for browser JSON APIs and the
  existing Rails stack.
- committee (Ruby): mature, but OpenAPI 3.1 support is limited compared with openapi_first.

## Revisit when
A consumer cannot use JSON Schema 2020-12, or event volume requires a binary format.
