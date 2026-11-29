# AEOS Living World — Visual Concept Exploration (Phase 2 Design Research)

> **Status:** Static visual exploration mockups only (**not** functional UI software).
> Created per [AEOS Project Constitution v3.0 §16](../PROJECT_CONSTITUTION.md) and
> [ADR-0014](../adr/0014-living-world-and-dual-view-architecture.md) for human design review
> prior to selecting a visual direction, rendering engine, or production sprite pipeline.
> Numbers and Work Orders shown inside the mockups (e.g. `WO-418`, `WO-204`, `$1.42`)
> are **illustrative mockup placeholders**, never live operational data.

---

## Concepts Explored

All three directions were generated using Google Antigravity's `image-generator` with a shared
light-mode enterprise UI framing (Dual-View toggle: `Living World` / `Operations Network`),
calm daylight palettes, and zero decorative neon/cyberpunk clutter. Asset metadata, dimensions,
and SHA-256 digests are recorded in [`design/concepts/manifest.json`](../../design/concepts/manifest.json).

### Concept A — Premium Isometric 2.5D Enterprise Civilization (`isometric_2_5d`)
- **Overview:** `design/concepts/concept-a-isometric-overview.jpg` — Architectural maquette
  campus (timber, glass, stone, reflecting courtyard) with central Holding HQ and 6 subsidiary
  pavilions.
- **Interior & Inspector:** `design/concepts/concept-a-isometric-interior.jpg` — Cutaway of
  Software & Digital Systems showing CEO office, Solution Architecture whiteboard lounge,
  Engineering workstation cluster, QA bench with curved handoff arc, and a clean light-mode
  Agent Inspector side drawer.
- **Visual QA notes:** Highest executive/enterprise polish and cleanest visual match with
  `apps/manager-web` tokens. Minor mockup text quirks (overview toggle reads `Campus Map`;
  only one facade carries signage; 8 miniature characters rendered).

### Concept B — Illustrated Virtual Office Society (`illustrated_office`)
- **Overview:** `design/concepts/concept-b-illustrated-overview.jpg` — Editorial architectural
  ink-and-wash campus with every subsidiary clearly labelled (`AEOS Holding HQ`, `Software Studio`,
  `Media Production House`, `Health Research Wing`, `Finance Center`, `Robotics Lab`, `AI Academy`).
- **Interior & Inspector:** `design/concepts/concept-b-illustrated-interior.jpg` — Intimate 3/4
  office workspace with 6 recognizable illustrated AI employees, selection ring, diagram handoff
  review between Solution Architect and QA, and matching character portrait in the right-hand
  Agent Inspector.
- **Visual QA notes:** Strongest character individuality and warmth; cleanest match between
  in-scene character and inspector portrait; highly compatible with lightweight 2D sprite atlases
  in PixiJS.

### Concept C — Stylized Low-Poly Enterprise World (`stylized_low_poly`)
- **Overview:** `design/concepts/concept-c-lowpoly-overview.jpg` — Sculptural alabaster plinth
  diorama with color-coded low-poly subsidiary districts connected by bridges and zoom controls.
- **Interior & Inspector:** `design/concepts/concept-c-lowpoly-interior.jpg` — Geometric cutaway
  of Engineering & QA with floating role labels, subtle geometric status beacons, dashed handoff
  link, and floating Agent Inspector card.
- **Visual QA notes:** Strongest macro spatial hierarchy at Level 1. Faceless low-poly figurines
  reduce individual character recognition compared to Concepts A and B; minor text artifact on
  Holding HQ facade (`AECIS` instead of `AEOS`).

---

## Comparative Evaluation (Constitution §16.2 Criteria)

| Criterion | Concept A (Isometric 2.5D) | Concept B (Illustrated Office) | Concept C (Stylized Low-Poly) |
|---|---|---|---|
| **Visual quality** | Architectural museum-grade, refined & timeless | Warm, distinctive editorial craft | Crisp sculptural diorama |
| **Readability** | High spatial clarity; calm negative space | Highest label & role readability | High macro clarity; denser callouts inside |
| **Character consistency** | High (consistent proportions, subtle details) | **Highest** (faces, expressions, matching portraits) | Medium (faceless figurines limit individuality) |
| **Interaction clarity** | Very clean handoff arc + side-drawer UX | Very clear selection ring + diagram collaboration | Clean callout badges + dashed handoff |
| **Brand identity** | Serious enterprise OS ("architectural maquette") | Friendly, living AI studio society | Modern geometric tech diorama |
| **Maintainability** | High via modular isometric tile/building templates | **Highest** via 2D layered vector/sprite templates | Medium (consistent 3D/pre-rendered angles harder) |
| **Rendering performance** | High in PixiJS 2D isometric sprite renderer | **Highest** in PixiJS 2D layered sprite atlases | High if pre-rendered sprites; heavy if realtime 3D |
| **Asset production cost** | Moderate (strict isometric projection alignment) | **Lowest** (2D sprites + modular furniture/rooms) | Higher (3D meshes or multi-angle baked sprites) |
| **Accessibility** | High contrast, calm background, clean overlays | High contrast, clear labels, low motion noise | Clean contrast; requires non-color status badges |
| **Desktop & mobile** | Scales cleanly via zoom/LOD + drawer collapse | Scales cleanly at both desktop and compact mobile | Level 1 plinth zooms well; cutaway tight on mobile |

---

## Recommendation & Decision Gate

- **Preferred starting direction (subject to human review):** **Concept A (Premium Isometric 2.5D)**
  for the architectural enterprise brand identity, optionally blending **Concept B's crisp character
  portrait/silhouette clarity** so persistent AI employee characters remain instantly recognizable
  in both the workspace and the Agent Inspector.
- **Alternative strong candidate:** **Concept B (Illustrated Virtual Office Society)** if maximum
  character warmth, lowest sprite-atlas production cost, and fastest Phase 7 vertical-slice velocity
  are prioritized.
- **Next step:** Present these 3 directions to the Human Ultimate Administrator for selection before
  generating any production character sprite sheets, building templates, or installing PixiJS
  (Phase 7 / Milestone 7). Engineering work continues independently on Milestone 3 (Work Orders &
  Execution Foundations).
