# ADR-0006: Versioned organization blueprint import

- Status: Accepted
- Date: 2026-11-22

## Context
The master prompt names blueprint v0.3 (7 executive domains, 23 holding offices,
109 subsidiary departments) as authoritative and forbids silently inventing an
alternative or hardcoding the hierarchy in the UI. The canonical
`ai_enterprise_org_blueprint_v0_3.json` was **not supplied**. The UI demo bundle
(`AEOS_Human_Manager_UI_Demos/demo_data.json`, `version: "0.3"`) states that its
org chart comes from that file and contains the full structure, plus simulated
metrics.

## Decision
- Define the canonical format `aeos.org-blueprint/v1` (JSON Schema in
  `packages/contracts`).
- Derive `organization/blueprints/aeos-org-blueprint.v0.3.0.yaml` with a
  committed, deterministic extractor that copies **structure only** and records
  `status: derived`, the source SHA-256 and the excluded simulated fields.
  Verified counts: 7 domains, 23 offices, 12 companies, 109 departments,
  347 positions.
- Modelling decisions recorded in the file's provenance: "Group CEO" listed as an
  office role becomes a head reference; v0.3 does not specify functional
  reporting inside subsidiaries, so department positions report to the company
  CEO (basis `derived`) until a canonical mapping exists.
- `Organizations::BlueprintImporter` reconciles DB ↔ blueprint: validated before
  writing, idempotent, atomic; retires (never deletes) rows that disappear,
  reactivates rows that return, closes reporting lines/ownerships, records
  `organization_change_events`, an audit event and an outbox event; only touches
  rows whose `blueprint_key` matches (OCP-created units survive).
- Staffing is separate (`Workforce::InitialStaffing`): one persistent agent
  identity per vacant position; identities consume no tokens.
- Critical roles from the prompt live in `organization/roles/role-catalog.v1.yaml`
  with documented aliases; uncovered critical roles are reported as gaps
  (technical-lead, agent-learning-specialist in v0.3).

## Consequences
When the canonical v0.3 file arrives: write an extractor (or hand-convert) to
the same format with `status: canonical`, keep keys stable, and import — the
importer will show exactly what changed.

## Revisit when
The canonical blueprint is supplied, or organization changes start flowing
through Organization Change Proposals (M8) and the blueprint becomes a
bootstrap-only artifact.
