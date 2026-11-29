# ADR-0015: Living World SSE stream, route-level code splitting and the renderer decision

- Status: Accepted
- Date: 2026-11-28
- Deciders: Principal Architect
- Amends: [ADR-0014](0014-living-world-and-dual-view-architecture.md) (delivery milestone of the SSE stream and of the renderer evaluation) · Extends: [ADR-0008](0008-manager-web-stack.md)

## Context

ADR-0014 planned two things for Milestone 7: the projection would be delivered as
"REST snapshot + SSE delta stream", and PixiJS would be evaluated against HTML5
Canvas / SVG. The Milestone 7 slice shipped without either:

- `apps/manager-web` polled `GET /api/v1/world/projection` every 15 s
  (`refetchInterval: 15_000`), and `docs/IMPLEMENTATION_STATUS.md` recorded the push
  transport as "queued for scale hardening" (Milestone 12). No ADR recorded the
  deferral; this one does.
- The Living World was built with DOM/SVG and lightweight CSS motion. The interior
  floorplan places at most `MAX_FLOORPLAN_CHARACTERS = 6` characters and offers a
  full list view for the rest, so no renderer dependency was installed and the
  required "profile at 347+ agents" step (ADR-0014 §8) had not been run.
- The production bundle was a single 644.40 kB chunk (gzip 183.25 kB), over Vite's
  500 kB warning.

## Decision

### 1. `GET /api/v1/world/stream` (Server-Sent Events)

- `Api::V1::WorldStreamsController#show` uses `ActionController::Live` and is
  authorized exactly like the REST projection (`authorize :world, :show?`, same
  `Visibility`, same 401/403/422 problem documents, same `staleness_threshold_seconds`
  parameter).
- Each `projection` event's `data` is `{"data": <visual-state-projection.v1>}` built by
  the same `World::ProjectionBuilder.build_projection` call as the REST endpoint, so the
  stream can never show activity the snapshot would not. The event `id` is the
  projection's `stream_cursor` (latest outbox event id).
- The first event is sent immediately. Afterwards a cheap change signature
  (max `updated_at` of the visible agent runs, agent interactions, position
  assignments and agents, plus the latest outbox `created_at`) is checked every
  2 s; the projection is rebuilt only when it moves, and at least every 30 s so
  evidence ageing past the staleness threshold is still pushed. A rebuilt document
  is sent only when its canonical digest (ignoring `projected_at`) changed.
- `: heartbeat` comments every 15 s keep proxies from closing an idle stream; a
  `retry: 3000` hint sets the reconnect delay.
- **Bounded lifetime:** the server closes the stream after 300 s. EventSource
  reconnects on its own and receives a fresh snapshot, so one tab never pins a Puma
  thread (and the Live thread's database connection, which is checked out only per
  poll) indefinitely, and an access-grant change takes effect within one lifetime.
- The OpenAPI document declares the path with `text/event-stream`; integration
  tests (`test/integration/api/world_stream_api_test.rb`) cover 200/401/403/422,
  equality with the REST projection, de-duplication, change pushes and heartbeats
  by shortening the class-level tunables.

### 2. Client: push first, polling only as a fallback

`useWorldProjection` seeds the TanStack Query cache from the REST snapshot and
`useWorldProjectionStream` (`src/api/worldStream.ts`) writes each pushed projection
into the same cache entry. Polling every 15 s is active only while the stream is
connecting/reconnecting, refused by the server (EventSource `CLOSED`), or when
`EventSource` is unavailable. Payloads that are not a `visual-state-projection/v1`
document are ignored. The EventSource is same-origin (Vite proxy in development),
so the HttpOnly session cookie is sent without `withCredentials`.

### 3. Route-level code splitting

Every page route uses React Router's `lazy` (the data-router equivalent of
`React.lazy` + `Suspense`: the router loads the chunk during navigation, so there is
no Suspense fallback flash and a failed chunk load reaches `RouteErrorBoundary`).
The auth gate, app shell, error and not-found pages stay eager; the root route has a
`HydrateFallback` for the initial lazy match. The framework runtime (React, React
DOM, React Router, TanStack Query) is a separate long-lived chunk via Rolldown
`output.codeSplitting`.

### 4. Renderer: stay on DOM/SVG; do not add PixiJS now

Measured on 2026-11-28 against the seeded enterprise (347 staffed agents,
`/api/v1/world/projection` = 131 kB, `/api/v1/world/scene?level=enterprise_world` =
152 kB), Vite dev build (unminified React), Chromium browser pane. The pane was
hidden, so paint timings (FCP/LCP) were throttled and are **not** reported; the
numbers below are main-thread work (`PerformanceObserver` long tasks, which are
recorded regardless of visibility), time from the interaction until the DOM stopped
changing (`MutationObserver`, 750 ms quiet window) and DOM size.

| Scenario | Settled after | Long tasks (>50 ms) | DOM nodes |
|---|---|---|---|
| Campus initial load (`/world`) | API responses 314–395 ms (dev server) | 0 | 344 |
| Enter AI Holding interior (64 agents; floorplan shows 6) | 70 ms | 0 | 333 |
| Holding interior → List view (all 64 agents) | 44 ms | 0 | 1,295 |
| Holding → Operations Network | 64 ms | 0 | 1,201 |
| Network → Living World campus | 26 ms | 0 | 472 |
| Campus filter "engineer" across 347 agents | 9 ms | 0 | 264 |
| SSE first `projection` event (347 agents, 131 kB) | 95 ms | — | — |

With the stream open, the page made no further REST projection requests over 70 s
(polling suspended). No scenario produced a long task, and the largest view stays
under 1.3k DOM nodes, because the campus aggregates per company and the floorplan
caps placed characters. A WebGL renderer would add a dependency and an asset
pipeline without removing a measured bottleneck, so PixiJS is not adopted.

## Consequences

- Bundle: main chunk 644.40 kB → 62.33 kB (gzip 183.25 → 20.39 kB) plus a
  354.65 kB framework chunk (gzip 110.30 kB) and per-page chunks; the largest page
  chunk is the Living World at 58.29 kB (gzip 15.48 kB). The 500 kB warning is gone.
  Initial download is about the same (~417 kB); the gain is that only the visited
  page loads and the framework chunk stays cached across app deploys.
- Each open Living World tab holds one Puma thread (plus a Live thread) for up to
  300 s at a time. Puma's thread count must leave room for API requests when many
  managers keep the world open.
- Every change re-sends the full projection (131 kB at 347 agents). That is fine
  at the current change rate but grows linearly with agents.
- Paint timings still need a run with the browser visible (or a headless
  production-build trace); the main-thread and DOM numbers above are dev-build
  upper bounds.

## Alternatives considered

- **ActionCable/WebSockets:** bidirectional, but needs a cable adapter (Redis or
  Solid Cable) and a second protocol for a one-way feed; SSE works over the existing
  HTTP stack, proxy and cookie auth.
- **Generic `/api/v1/events/stream`:** pushing raw domain events would move the
  projection logic (and its anti-fabrication rules) into the browser; the stream
  stays a projection of server-owned state as ADR-0014 requires.
- **Long polling:** simpler on threads, but adds latency and request churn and
  still needs change detection; the bounded-lifetime SSE stream gives the same
  thread release with push latency.
- **Unbounded SSE stream:** fewer reconnects, but pins threads and DB checkout
  windows forever and never re-checks authorization.
- **`React.lazy` + `Suspense` per route:** equivalent splitting, but with a data
  router it renders fallbacks after navigation commits; route `lazy` loads during
  navigation and reports load failures to the route error boundary.

## Revisit when

- The floorplan needs to place far more than `MAX_FLOORPLAN_CHARACTERS` characters,
  a view exceeds ~3k DOM nodes, or profiling (with paint) shows long tasks or
  dropped frames during animation — re-run the PixiJS vs Canvas/SVG evaluation.
- Projection size or change rate makes full-document pushes costly (e.g. thousands
  of agents or sub-second changes) — switch to delta events keyed by
  `stream_cursor` with `Last-Event-ID` resume.
- Concurrent stream connections approach Puma's thread budget — move streaming to
  a dedicated process or an evented server.
