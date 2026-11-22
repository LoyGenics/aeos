# ADR-0002: Rails modular monolith for the Enterprise Control Plane

- Status: Accepted
- Date: 2026-11-22

## Context
The control plane owns durable business state (organization, workforce,
governance, work orders, finance) and authorization policy. The master prompt
requires explicit module boundaries, no microservice per subsidiary, and
separately scalable execution workers.

## Decision
- `services/core-api` is a Rails 8.1 **API-only** app and the single owner of
  business state.
- Bounded contexts are Ruby namespaces inside conventional Rails directories:
  `Organizations::`, `Workforce::`, `Capabilities::`, `Identity::`,
  `Governance::` (models/services in `app/models/<context>/`, policies in
  `app/policies/<context>/`). Ownership and allowed dependencies are documented
  in `docs/architecture/MODULE_BOUNDARIES.md`.
- Long-running agent work never runs in web requests. Short routine jobs will
  use Active Job; durable long-running workflows use Temporal (ADR-0009).
- Deployment boundaries are independent of organizational boundaries: adding a
  subsidiary adds rows, not services.

## Alternatives considered
- Rails engines per context: stronger isolation, but heavy ceremony for five
  small contexts. Revisit when contexts grow.
- Packwerk: useful static boundary checks; deferred until there is enough code
  for violations to be likely (tracked in IMPLEMENTATION_STATUS).
- Microservices: rejected — premature distribution of a single consistency domain.

## Consequences
Cross-context processes (e.g. blueprint import touching Workforce and
Capabilities) are explicit application services, documented as such.

## Revisit when
A context needs an independent release cadence or scaling profile, or boundary
violations appear in review (then add Packwerk or engines).
