# ADR-0014: AI Living World and Dual-View Architecture

- Status: Accepted — **Concept A (Premium Isometric 2.5D Enterprise Civilization)** selected by Human Ultimate Administrator on 2026-11-26 (contracts `world-scene.v1` / `visual-state-projection.v1` implemented; functional Dual-View vertical slice builds atop real execution events in Milestones 3–7)
- Date: 2026-11-26
- Deciders: Principal Architect, Product Design Director (+ Human Ultimate Administrator design gate)
- Source: [AEOS Project Constitution v3.0 §15–18](../PROJECT_CONSTITUTION.md) · Extends: [ADR-0008](0008-manager-web-stack.md) · Visual concepts: [LIVING_WORLD_CONCEPTS.md](../design/LIVING_WORLD_CONCEPTS.md)

## Context

AEOS is designed to let a human manager observe, inspect, and govern an evolving multi-company AI enterprise. Purely tabular dashboards obscure spatial organization, cross-company collaboration, and live operational flow; conversely, decorative "virtual office" toys fabricate activity and hide verifiable operational evidence.

### Verified facts (2026-11-26)
- `apps/manager-web` is implemented and verified on React 19.3, TypeScript 6.0, Vite 8.3, `react-router` 8.5, TanStack Query 5, CSS custom-property design tokens + CSS Modules, and `lucide-react` ([ADR-0008](0008-manager-web-stack.md)). It currently uses a constrained shell layout for administrative views (Overview, Organization Explorer, Agents, Roles, Capabilities, Standards, Audit).
- `@xyflow/react` and `elkjs` are planned in ADR-0008 for the Operations Network waterfall graph, but neither is installed yet because **no execution events, Work Orders, or activity projector exist yet** (API reports `activity.state = no_activity_recorded`).
- Three competing static visual directions have been generated in `design/concepts/` (6 images + `design/concepts/manifest.json`) and evaluated in [LIVING_WORLD_CONCEPTS.md](../design/LIVING_WORLD_CONCEPTS.md):
  - **Concept A:** Premium Isometric 2.5D Enterprise Civilization (`isometric_2_5d`)
  - **Concept B:** Illustrated Virtual Office Society (`illustrated_office`)
  - **Concept C:** Stylized Low-Poly Enterprise World (`stylized_low_poly`)
- None of the concepts are functional UI software; no graphics engine or sprite pipeline has been installed.

### Engineering judgment
- Establishing the scene, asset-manifest, and event-projection contracts (`world-scene.v1`, `visual-state-projection.v1`) now prevents frontend and backend teams from inventing conflicting state models when execution events arrive in Milestones 3–7.
- A single server-owned projection feeding both views guarantees that the **AI Living World** and **Operations Network** can never disagree about whether an agent is actually working, blocked, collaborating, or idle.
- Deferring renderer installation and mass asset generation until (a) the human owner selects a visual direction and (b) real execution events exist avoids premature dependencies and fake dashboards.

## Decision

### 1. Extend ADR-0008 — one unified frontend application
- Preserve the existing `apps/manager-web` stack (React 19, TypeScript 6, Vite 8, `react-router`, TanStack Query, CSS custom-property design tokens + CSS Modules, generated OpenAPI types) and planned Operations Network stack (`@xyflow/react` + `elkjs`).
- Do **not** build a separate standalone frontend application for the Living World. Both views share authentication, design tokens, Agent Inspector panels, Work Order drawers, accessibility patterns, and light/dark/system themes.

### 2. Dual-View over ONE server-owned event projection and shared URL state
`apps/manager-web` presents two complementary operational views:
- **AI Living World:** interactive spatial visualization of companies, departments, persistent AI employee characters, and real work interactions.
- **Operations Network:** professional waterfall graph (Organization, Work Dependency, Interaction, and Experience graphs kept distinct — never conflating reporting lines with active collaboration).

Both views consume **one server-owned event projection** (`packages/contracts/schemas/world/visual-state-projection.v1.schema.json`, delivered via REST snapshot + SSE delta stream in Milestone 7) and share URL query/route state (`view`, `company`, `department`, `agent`, `work_order`). Switching between `Living World` and `Operations Network` preserves focus with **zero duplicated domain logic**.

### 3. Four-level spatial hierarchy
`packages/contracts/schemas/world/world-scene.v1.schema.json` models four navigable spatial levels matching the authoritative organization hierarchy:
1. `enterprise_world` — Holding HQ, subsidiary districts, shared infrastructure, AI Academy, Research facilities.
2. `company_interior` — Subsidiary view: CEO office, departments, active work, cross-company collaboration indicators.
3. `department_workspace` — Interactive workspace with workstations, review benches, meeting/collaboration zones, and persistent AI employees.
4. `agent_detail` — Selected individual character paired with the unified React Agent Inspector (identity, portrait, role, status, Work Order, backend/model, tools, skills, experience, usage/cost, artifacts, evidence).

### 4. Persistent character identity bound to `agent_id` UUID
- Every AI employee's visual appearance (portrait, character preset/sprite sheet reference, role visual cues) is stably bound to its persistent `agent_id` UUID (not to an ephemeral `AgentRun` or position title).
- Characters preserve visual identity across sessions, across scenes, and across organizational moves (department transfer, promotion, merger). Random per-render character generation is forbidden.

### 5. Modular scene templates + versioned asset manifest pipeline
- Scenes are composed from **reusable modular templates** (`template_key` for buildings, rooms, workstations, meeting areas, laboratories, shared spaces) rather than bespoke generated images per department, so authorized organizational evolution (M10: new, split, or merged departments) updates the world automatically.
- Every visual asset is tracked in a versioned `asset_manifest` (`world-scene.v1`) recording manifest `version` and SHA-256 `digest`, plus per-asset `asset_key`, `kind`, `path`, `version`, `license`, `provenance`, `dimensions`, and `lod_levels`. Generated concept art is explicitly tagged as concept-only and is never treated as production-ready animation without alignment, transparency, and performance checks.

### 6. Strict anti-hallucination and truthfulness invariants
Visual storytelling must clarify real operational state and never fabricate activity:
- **Evidence-gated operational animations:** `visual-state-projection.v1` forbids `visual_state` values `working`, `collaborating`, or `reviewing` unless backed by non-null `last_evidence_event_id` and `last_evidence_at`, `evidence_stale: false`, and `operational_state` in `running | review`. Agents with `operational_state: no_activity_recorded` may project only as `idle | offline`; agents whose `operational_state` is `stale` or whose `evidence_stale` is `true` may project only as `stale | offline`.
- **Ambient motion separation:** subtle decorative ambient motion (e.g., idle breathing, lighting) is explicitly separated from operational states so a human observer can never mistake an idle employee for one actively consuming tokens or holding a meeting.
- **Isolated demo mode:** any non-production demonstration uses an isolated `data_origin: demo_simulation` source that enforces `demo_banner_required: true` at the schema level; simulated data is never mixed into operational paths.
- **Deterministic visual behavior:** animations and character state transitions are driven by deterministic client state machines mapped from server projection events (`event_mapping_rules` with `requires_evidence: true`) — **zero LLM calls** are spent animating the world.

### 7. Rendering technology evaluation plan (gated on human concept selection)
1. **Human design gate:** Present Concepts A, B, and C ([LIVING_WORLD_CONCEPTS.md](../design/LIVING_WORLD_CONCEPTS.md)) for review and selection before installing rendering dependencies or generating production sprites.
2. **Primary candidate to evaluate (Milestone 7):** **PixiJS** (2D / isometric WebGL-accelerated sprite renderer with canvas fallback) compared against lightweight **HTML5 Canvas / SVG** for the 5–10 character vertical slice.
3. **Optional animation evaluation:** evaluate **Rive** or structured sprite sheets for character state animations once a concept direction is approved.
4. **No heavyweight 3D engine:** Three.js / Babylon.js are **not** adopted unless a future measured product requirement justifies their bundle size, asset pipeline cost, and GPU overhead.

### 8. Performance, accessibility, and shell layout requirements
- **Scalability safeguards:** progressive scene loading, texture atlases, asset reuse, viewport culling, level of detail (LOD), company-level aggregation at `enterprise_world` zoom, and animation throttling. Render performance must be profiled at representative counts (347+ agents) before scaling beyond the first vertical slice.
- **Accessibility:** honor `prefers-reduced-motion` (static state badges instead of motion), provide full keyboard navigation across buildings/departments/agents, expose screen-reader accessible ARIA overlays, and maintain complete operational parity in **Operations Network** and standard tabular/list views (no management action is trapped exclusively inside a canvas).
- **Full-bleed shell layout mode (Milestone 7):** extend `apps/manager-web`'s existing shell with an optional full-bleed viewport mode (edge-to-edge canvas/graph canvas + compact floating toolbar + collapsible right-hand Agent Inspector drawer) while retaining the standard constrained layout for forms, tables, and audit logs.

### 9. First functional vertical slice scope (Milestone 7)
Build **one** subsidiary/department workspace with **5–10 representative persistent characters** (e.g., Software & Digital Systems: CEO, BA, Solution Architect, Engineer, QA) wired to **real** Milestone 4–6 execution events, Work Orders, collaboration handoffs, and the Operations Network toggle. Scale across all 12 subsidiaries only after visual craft, truthfulness, accessibility, and frame-rate benchmarks pass.

## Alternatives considered

- **3D WebGL engine (Three.js) from day one:** High asset-creation cost (3D rigging/animation for diverse professions), heavy GPU/battery load on laptops/mobile, and harder visual harmony with `apps/manager-web`'s calm light/dark token system — unjustified without measured need.
- **Separate standalone frontend app for Living World:** Duplicates authentication, CSRF handling, API client, Agent Inspector, Work Order drawers, and design tokens, guaranteeing visual and behavioral drift.
- **Client-side state derivation duplicated per view:** Causes Living World and Operations Network to show contradictory agent statuses or stale counts when events drop or arrive out of order.
- **Shipping an animated Living World in Milestone 2 with fake/simulated data:** Directly violates AEOS's non-negotiable no-fake-activity rule (Constitution §2.4, §17.5, §18.6) because no real agent execution exists yet.

## Consequences

### Positive
- Contracts (`world-scene.v1`, `visual-state-projection.v1`) and 3 visual concept directions exist early for review without bloating `apps/manager-web` dependencies or inventing fake runtime state.
- One server-owned projection guarantees structural truthfulness and Dual-View consistency.
- Modular templates future-proof the world for Milestone 10 organizational evolution.

### Negative & follow-up work
- Functional Living World UI waits until Milestone 7 (after real execution events exist in Milestones 4–6).
- Requires a human review decision on Concepts A, B, and C ([LIVING_WORLD_CONCEPTS.md](../design/LIVING_WORLD_CONCEPTS.md)) to promote this ADR from `Proposed` to `Accepted` with a locked visual direction and chosen 2D renderer.
- **Milestone 7 follow-up:** implement server-side activity projector + SSE endpoint, add full-bleed shell mode in `apps/manager-web`, install chosen 2D renderer + `@xyflow/react`/`elkjs`, build the 5–10 character Software Company vertical slice, and run performance + accessibility audits.

## Revisit when

- The Human Ultimate Administrator selects among Concepts A, B, and C (update status to `Accepted` and record the chosen rendering engine and asset pipeline).
- Benchmarks at 347+ agents show the selected 2D renderer cannot sustain smooth frame rates across target desktop/mobile devices.
- Future product requirements introduce a measured need for realtime 3D scenes or collaborative multi-user spatial editing.

## Amendment (2026-12-01): Level 3 department workspace in the manager

The company interior lists its org units (from the `company_interior` scene) as keyboard
buttons. Choosing one sets `level=department_workspace&company=…&department=…` and requests
`GET /api/v1/world/scene` with `company_key` and `org_unit_key`. The view draws only what
that scene and the shared projection hold: the unit location is the stage, each workstation
keeps the scene's coordinates (one per non-retired position), and each active agent sits at
its `home_location_id`. A position without an active agent is labelled "No active agent".
Ring colours, state tags and handoff arcs use the same evidence gates as Level 2. An arc is
drawn only when both agents are in the department. A "Current runs" table lists agents whose
projection entry carries an `active_execution_id`. If no agent there has any run, it says
`no_activity_recorded`. "Current Work Orders" lists open Work Orders (not accepted,
delivered, rejected or cancelled) whose responsible org unit is the department. They come
from a new `org_unit` filter on `GET /api/v1/work_orders`, applied inside the caller's
policy scope; one page holds up to 200, and the view says when more exist. A department in a
company the principal cannot see returns 404, which the view shows as "Department workspace
not found", with the breadcrumb still offering the way back. The demo banner rule is
unchanged.

Not claimed: review benches, meeting zones or per-workstation templates (one stage image is
reused); sprites or animation (C-17.3-01); live updates of the Work Order table beyond normal
query refetches; more than twelve workstations on the floorplan (the rest appear only in
List view). The arc rule hides a real cross-department handoff at this level; the company
interior (when both agents are on its floorplan) and the Interaction graph can still show it.
