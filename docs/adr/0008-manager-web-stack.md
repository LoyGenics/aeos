# ADR-0008: Manager web application stack

- Status: Accepted
- Date: 2026-11-22

## Context
The Human Manager UI must be a real interactive application backed by the API,
with light/dark/system themes, responsive layouts, accessibility, and later a
large interactive organization graph (React Flow + ELK.js, Milestone 6).

## Decision
React 19.3 + TypeScript 6.0 + Vite 8, react-router (data router), TanStack Query
for server state, CSS custom-property design tokens with CSS Modules (no
component library), Vitest + Testing Library, ESLint 10 flat config with
typescript-eslint. API types are generated from the OpenAPI contract. The dev
server proxies `/api` to core-api so the browser stays same-origin (cookie
session + CSRF). Exact dependency versions are pinned in
`apps/manager-web/package.json`.

React Flow (`@xyflow/react` 13.0.2) and `elkjs` 0.12.1 are the intended graph
stack; their APIs will be verified from installed package docs when Milestone 6
starts (both major versions are newer than our reference knowledge).

## Alternatives considered
- Next.js: SSR adds a second server runtime with no current benefit for an
  authenticated admin console.
- Tailwind/shadcn: fast, but the design system is small enough for tokens + CSS
  Modules and avoids generic-looking UI.

## Revisit when
The app needs SSR/SEO (customer portal), or the graph view requires WebGL-level
rendering beyond React Flow's limits (benchmark at real node counts first).
