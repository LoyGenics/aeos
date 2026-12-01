import type { BadgeTone } from '../../components/Badge';
import type {
  CompanySummary,
  VisualStateProjection,
  WorkOrderState,
  WorkOrderSummary,
  WorldScene,
} from '../../api/types';

export type WorldViewMode = 'world' | 'network';
export type WorldLevel = 'enterprise_world' | 'company_interior' | 'department_workspace';
export type NetworkGraphKind = 'organization' | 'work' | 'interaction' | 'experience';

export type WorldSceneCharacter = WorldScene['characters'][number];
export type WorldSceneLocation = WorldScene['locations'][number];
export type ProjectedAgent = VisualStateProjection['agents'][number];
export type ProjectedInteraction = VisualStateProjection['interactions'][number];
export type StreamHealth = VisualStateProjection['stream_health'];

export type StateRingKind = 'emerald' | 'cobalt' | 'amber' | 'stale' | 'stone';

export interface TruthfulAgentState {
  operationalState: ProjectedAgent['operational_state'];
  visualState: ProjectedAgent['visual_state'];
  label: string;
  operationalLabel: string;
  badgeTone: BadgeTone;
  ringKind: StateRingKind;
  isActive: boolean;
  isStale: boolean;
  hasFreshEvidence: boolean;
}

export interface CampusPinConfig {
  companyKey: string;
  x: number;
  y: number;
  fallbackLabel: string;
}

export type InteriorZoneKey = 'executive' | 'architecture' | 'engineering' | 'qa';

export interface InteriorZoneConfig {
  key: InteriorZoneKey;
  label: string;
  subtitle: string;
  labelX: number;
  labelY: number;
  slots: readonly { x: number; y: number }[];
}

/** A character positioned on a stage, in percentages of the stage width and height. */
export interface StagePoint {
  character: WorldSceneCharacter;
  x: number;
  y: number;
}

export interface PlacedCharacter extends StagePoint {
  zone: InteriorZoneKey;
}

export interface ActiveArc {
  interaction: ProjectedInteraction;
  source: StagePoint;
  target: StagePoint;
}

const SAFE_ASSET_PATH = /^[a-z0-9][a-z0-9/_-]*\.[a-z0-9]{2,5}$/i;
const SAFE_ASSET_SLUG = /^[a-z0-9]+([._-][a-z0-9]+)*$/i;

export const STAGE_FALLBACK_PATHS = {
  enterpriseWorld: '/world/concept-a/enterprise-world-stage.jpg',
  softwareInterior: '/world/concept-a/software-interior-stage.jpg',
} as const;

export const PORTRAIT_KEYS = [
  'portrait-ceo',
  'portrait-business-analyst',
  'portrait-solution-architect',
  'portrait-security-engineer',
  'portrait-backend-engineer',
  'portrait-frontend-engineer',
  'portrait-qa-evaluator',
  'portrait-research-scientist',
] as const;

const ROLE_PORTRAIT_RULES: ReadonlyArray<readonly [(typeof PORTRAIT_KEYS)[number], RegExp]> = [
  ['portrait-ceo', /\b(ceo|chief|vp|director|executive|strategy|officer|head)\b/i],
  ['portrait-security-engineer', /\b(security|risk|compliance|audit|privacy|trust|sec)\b/i],
  ['portrait-qa-evaluator', /\b(qa|quality|test|evaluator|verification|reliability)\b/i],
  ['portrait-research-scientist', /\b(research|scientist|ml|ai|experiment|analytics|lab|data scientist)\b/i],
  ['portrait-solution-architect', /\b(architect|staff|principal|platform|infra|sre|devops|cloud|systems?)\b/i],
  ['portrait-frontend-engineer', /\b(frontend|ui|ux|design|mobile|web|visual|illustrator|media|creative)\b/i],
  ['portrait-backend-engineer', /\b(backend|api|database|data engineer|integration|engineer|developer)\b/i],
  [
    'portrait-business-analyst',
    /\b(analyst|product|requirements|project|operations|finance|legal|hr|marketing|sales|support)\b/i,
  ],
];

/** Concept A Level 1 campus pavilion coordinates over enterprise-world-stage.jpg (1376x768). */
export const CAMPUS_PAVILION_PINS: readonly CampusPinConfig[] = [
  { companyKey: 'holding', x: 50, y: 48, fallbackLabel: 'Holding HQ' },
  { companyKey: 'software', x: 33, y: 26, fallbackLabel: 'Software' },
  { companyKey: 'media', x: 65, y: 24, fallbackLabel: 'Media' },
  { companyKey: 'health', x: 79, y: 49, fallbackLabel: 'Health' },
  { companyKey: 'finance', x: 67, y: 72, fallbackLabel: 'Finance' },
  { companyKey: 'robotics', x: 34, y: 72, fallbackLabel: 'Robotics' },
  { companyKey: 'education', x: 19, y: 48, fallbackLabel: 'Education' },
];

/** Concept A Level 2–3 architectural interior zones over software-interior-stage.jpg (1376x768). */
export const INTERIOR_ZONES: readonly InteriorZoneConfig[] = [
  {
    key: 'executive',
    label: 'CEO Office',
    subtitle: 'Executive oversight',
    labelX: 29,
    labelY: 13,
    slots: [{ x: 29, y: 34 }],
  },
  {
    key: 'architecture',
    label: 'Architecture & BA Lounge',
    subtitle: 'Design & specification',
    labelX: 69,
    labelY: 16,
    slots: [
      { x: 63, y: 34 },
      { x: 80, y: 39 },
    ],
  },
  {
    key: 'engineering',
    label: 'Engineering Island',
    subtitle: 'Implementation workstations',
    labelX: 39,
    labelY: 46,
    slots: [
      { x: 38, y: 60 },
      { x: 54, y: 56 },
    ],
  },
  {
    key: 'qa',
    label: 'Independent QA Bench',
    subtitle: 'Verification & assurance',
    labelX: 70,
    labelY: 88,
    slots: [{ x: 69, y: 74 }],
  },
];

export const MAX_FLOORPLAN_CHARACTERS = 6;

export function parseViewMode(value: string | null): WorldViewMode {
  return value === 'network' ? 'network' : 'world';
}

export function parseWorldLevel(value: string | null): WorldLevel {
  if (value === 'company_interior' || value === 'department_workspace') return value;
  return 'enterprise_world';
}

export function parseGraphKind(value: string | null): NetworkGraphKind {
  if (value === 'work' || value === 'interaction' || value === 'experience') return value;
  return 'organization';
}

export function portraitKeyForRole(roleKey: string | null | undefined): (typeof PORTRAIT_KEYS)[number] {
  const normalized = (roleKey ?? '').toLowerCase().replace(/[._-]+/g, ' ');
  for (const [assetKey, pattern] of ROLE_PORTRAIT_RULES) {
    if (pattern.test(normalized)) return assetKey;
  }
  let hash = 0;
  for (let i = 0; i < normalized.length; i += 1) {
    hash = (hash * 31 + normalized.charCodeAt(i)) >>> 0;
  }
  return PORTRAIT_KEYS[hash % PORTRAIT_KEYS.length] ?? 'portrait-business-analyst';
}

export function portraitUrlForRole(roleKey: string | null | undefined): string {
  return `/world/concept-a/${portraitKeyForRole(roleKey)}.jpg`;
}

/**
 * Resolves a visual asset URL strictly from `scene.asset_manifest` when present,
 * validating safe relative path syntax before prefixing `/` so malformed paths
 * cannot escape `/world/concept-a/`.
 */
export function resolveAssetUrl(
  scene: WorldScene | undefined,
  assetKey: string | null | undefined,
  fallbackUrl: string,
): string {
  if (assetKey && scene?.asset_manifest.assets) {
    const asset = scene.asset_manifest.assets.find((entry) => entry.asset_key === assetKey);
    if (asset && SAFE_ASSET_PATH.test(asset.path)) {
      return `/${asset.path}`;
    }
  }
  if (assetKey && SAFE_ASSET_SLUG.test(assetKey)) {
    return `/world/concept-a/${assetKey}.jpg`;
  }
  return fallbackUrl;
}

export function formatRoleKey(roleKey: string): string {
  return roleKey
    .replace(/[._-]+/g, ' ')
    .replace(/\b(ceo|cto|cfo|coo|cpo|cso|qa|ba|sa|ai|ml|ui|ux|sre|api)\b/gi, (match) => match.toUpperCase())
    .replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
}

export function formatOperationalState(state: ProjectedAgent['operational_state']): string {
  switch (state) {
    case 'no_activity_recorded':
      return 'No activity recorded';
    case 'idle':
      return 'Idle';
    case 'running':
      return 'Running';
    case 'review':
      return 'In review';
    case 'blocked':
      return 'Blocked';
    case 'unavailable':
      return 'Unavailable';
    case 'disconnected':
      return 'Disconnected';
    case 'stale':
      return 'Stale';
  }
}

export function formatVisualState(state: ProjectedAgent['visual_state']): string {
  switch (state) {
    case 'idle':
      return 'Idle';
    case 'working':
      return 'Working';
    case 'collaborating':
      return 'Collaborating';
    case 'reviewing':
      return 'Reviewing';
    case 'awaiting_approval':
      return 'Awaiting approval';
    case 'blocked':
      return 'Blocked';
    case 'learning':
      return 'Learning';
    case 'offline':
      return 'Offline';
    case 'stale':
      return 'Stale';
  }
}

/**
 * Defensive client-side enforcement of ADR-0014 §6 anti-hallucination invariants.
 * Never projects active working/collaborating/reviewing states unless backed by
 * fresh non-stale evidence and an active connected/degraded stream.
 */
export function resolveTruthfulAgentState(
  projected: ProjectedAgent | undefined,
  streamHealth: StreamHealth | undefined,
): TruthfulAgentState {
  if (streamHealth === 'disconnected') {
    return {
      operationalState: projected?.operational_state ?? 'disconnected',
      visualState: 'offline',
      label: 'Offline',
      operationalLabel: 'Disconnected',
      badgeTone: 'outline',
      ringKind: 'stone',
      isActive: false,
      isStale: false,
      hasFreshEvidence: false,
    };
  }

  if (streamHealth === 'stale') {
    return {
      operationalState: projected?.operational_state ?? 'stale',
      visualState: 'stale',
      label: 'Stale',
      operationalLabel: 'Stale',
      badgeTone: 'warning',
      ringKind: 'stale',
      isActive: false,
      isStale: true,
      hasFreshEvidence: false,
    };
  }

  if (!projected) {
    return {
      operationalState: 'no_activity_recorded',
      visualState: 'idle',
      label: 'No activity recorded',
      operationalLabel: 'No activity recorded',
      badgeTone: 'neutral',
      ringKind: 'stone',
      isActive: false,
      isStale: false,
      hasFreshEvidence: false,
    };
  }

  const hasFreshEvidence = Boolean(
    projected.last_evidence_event_id && projected.last_evidence_at && !projected.evidence_stale,
  );

  if (
    projected.evidence_stale ||
    projected.operational_state === 'stale' ||
    projected.visual_state === 'stale'
  ) {
    return {
      operationalState: projected.operational_state,
      visualState: 'stale',
      label: 'Stale',
      operationalLabel: formatOperationalState(projected.operational_state),
      badgeTone: 'warning',
      ringKind: 'stale',
      isActive: false,
      isStale: true,
      hasFreshEvidence: false,
    };
  }

  if (
    projected.operational_state === 'unavailable' ||
    projected.operational_state === 'disconnected' ||
    projected.visual_state === 'offline'
  ) {
    return {
      operationalState: projected.operational_state,
      visualState: 'offline',
      label: 'Offline',
      operationalLabel: formatOperationalState(projected.operational_state),
      badgeTone: 'outline',
      ringKind: 'stone',
      isActive: false,
      isStale: false,
      hasFreshEvidence: false,
    };
  }

  const canProjectActive =
    hasFreshEvidence &&
    (projected.operational_state === 'running' || projected.operational_state === 'review');

  if (canProjectActive) {
    if (projected.visual_state === 'collaborating') {
      return {
        operationalState: projected.operational_state,
        visualState: 'collaborating',
        label: 'Collaborating',
        operationalLabel: formatOperationalState(projected.operational_state),
        badgeTone: 'accent',
        ringKind: 'cobalt',
        isActive: true,
        isStale: false,
        hasFreshEvidence: true,
      };
    }
    if (projected.visual_state === 'reviewing' || projected.operational_state === 'review') {
      return {
        operationalState: projected.operational_state,
        visualState: 'reviewing',
        label: 'Reviewing',
        operationalLabel: formatOperationalState(projected.operational_state),
        badgeTone: 'accent',
        ringKind: 'cobalt',
        isActive: true,
        isStale: false,
        hasFreshEvidence: true,
      };
    }
    if (projected.visual_state === 'learning') {
      return {
        operationalState: projected.operational_state,
        visualState: 'learning',
        label: 'Learning',
        operationalLabel: formatOperationalState(projected.operational_state),
        badgeTone: 'accent',
        ringKind: 'cobalt',
        isActive: true,
        isStale: false,
        hasFreshEvidence: true,
      };
    }
    return {
      operationalState: projected.operational_state,
      visualState: 'working',
      label: 'Working',
      operationalLabel: formatOperationalState(projected.operational_state),
      badgeTone: 'success',
      ringKind: 'emerald',
      isActive: true,
      isStale: false,
      hasFreshEvidence: true,
    };
  }

  if (hasFreshEvidence && projected.visual_state === 'awaiting_approval') {
    return {
      operationalState: projected.operational_state,
      visualState: 'awaiting_approval',
      label: 'Awaiting approval',
      operationalLabel: formatOperationalState(projected.operational_state),
      badgeTone: 'warning',
      ringKind: 'amber',
      isActive: false,
      isStale: false,
      hasFreshEvidence: true,
    };
  }

  if (
    hasFreshEvidence &&
    (projected.visual_state === 'blocked' || projected.operational_state === 'blocked')
  ) {
    return {
      operationalState: projected.operational_state,
      visualState: 'blocked',
      label: 'Blocked',
      operationalLabel: formatOperationalState(projected.operational_state),
      badgeTone: 'warning',
      ringKind: 'amber',
      isActive: false,
      isStale: false,
      hasFreshEvidence: true,
    };
  }

  if (projected.operational_state === 'no_activity_recorded') {
    return {
      operationalState: 'no_activity_recorded',
      visualState: 'idle',
      label: 'No activity recorded',
      operationalLabel: 'No activity recorded',
      badgeTone: 'neutral',
      ringKind: 'stone',
      isActive: false,
      isStale: false,
      hasFreshEvidence: false,
    };
  }

  return {
    operationalState: projected.operational_state,
    visualState: 'idle',
    label: 'Idle',
    operationalLabel: formatOperationalState(projected.operational_state),
    badgeTone: 'neutral',
    ringKind: 'stone',
    isActive: false,
    isStale: false,
    hasFreshEvidence,
  };
}

/**
 * Returns ONLY evidence-backed active interactions eligible for live SVG handoff arcs.
 * Enforces ADR-0014 §6: zero active arcs when stream is stale/disconnected or no agent
 * has fresh running/review evidence.
 */
export function getRenderableActiveInteractions(
  projection: VisualStateProjection | undefined,
): ProjectedInteraction[] {
  if (!projection) return [];
  if (projection.stream_health !== 'connected' && projection.stream_health !== 'degraded') {
    return [];
  }
  const hasVerifiedActiveAgent = projection.agents.some(
    (agent) => resolveTruthfulAgentState(agent, projection.stream_health).isActive,
  );
  if (!hasVerifiedActiveAgent) return [];
  return projection.interactions.filter((interaction) => interaction.active);
}

export const streamHealthDisplay: Record<StreamHealth, { label: string; tone: BadgeTone }> = {
  connected: { label: 'Connected', tone: 'success' },
  degraded: { label: 'Degraded', tone: 'warning' },
  stale: { label: 'Stale', tone: 'warning' },
  disconnected: { label: 'Disconnected', tone: 'danger' },
};

export function inferCompanyKeyForAgent(
  agentHandle: string,
  locationId: string | null | undefined,
  knownCompanyKeys: readonly string[],
): string {
  const sorted = [...knownCompanyKeys].sort((a, b) => b.length - a.length);
  for (const key of sorted) {
    if (agentHandle === key || agentHandle.startsWith(`${key}.`)) return key;
    if (locationId === `loc-company-${key}` || locationId === `loc-unit-${key}`) return key;
    if (locationId?.startsWith(`loc-unit-${key}.`)) return key;
  }
  return agentHandle.split('.')[0] ?? 'holding';
}

export function classifyInteriorZone(character: WorldSceneCharacter): InteriorZoneKey {
  const text = `${character.role_key} ${character.display_name} ${character.home_location_id}`
    .toLowerCase()
    .replace(/[._-]+/g, ' ');

  if (/\b(qa|quality|test|evaluator|verification|reliability|assurance|audit)\b/.test(text)) {
    return 'qa';
  }
  if (/\b(ceo|chief executive|company ceo|group ceo|president|managing director|executive)\b/.test(text)) {
    return 'executive';
  }
  if (
    /\b(architect|analyst|product|requirements|strategy|ux|ui|design|research|scientist|staff|principal)\b/.test(
      text,
    )
  ) {
    return 'architecture';
  }
  return 'engineering';
}

/**
 * Deterministically maps up to MAX_FLOORPLAN_CHARACTERS characters onto the 4
 * Concept A interior architectural zones, prioritizing selected and evidence-active
 * agents while avoiding coordinate overlap.
 */
export function placeInteriorCharacters(
  characters: readonly WorldSceneCharacter[],
  projectionById: ReadonlyMap<string, ProjectedAgent>,
  streamHealth: StreamHealth | undefined,
  selectedAgentHandle: string | null,
): PlacedCharacter[] {
  const ranked = [...characters].sort((a, b) => {
    const aSelected = a.agent_handle === selectedAgentHandle ? 1 : 0;
    const bSelected = b.agent_handle === selectedAgentHandle ? 1 : 0;
    if (aSelected !== bSelected) return bSelected - aSelected;

    const aState = resolveTruthfulAgentState(projectionById.get(a.agent_id), streamHealth);
    const bState = resolveTruthfulAgentState(projectionById.get(b.agent_id), streamHealth);
    const aPriority = aState.isActive ? 2 : aState.ringKind === 'amber' ? 1 : 0;
    const bPriority = bState.isActive ? 2 : bState.ringKind === 'amber' ? 1 : 0;
    if (aPriority !== bPriority) return bPriority - aPriority;

    return a.agent_handle.localeCompare(b.agent_handle);
  });

  // Select representative spread across zones when there are more than MAX_FLOORPLAN_CHARACTERS.
  let chosen: WorldSceneCharacter[];
  if (ranked.length <= MAX_FLOORPLAN_CHARACTERS) {
    chosen = ranked;
  } else {
    const byZone = new Map<InteriorZoneKey, WorldSceneCharacter[]>([
      ['executive', []],
      ['architecture', []],
      ['engineering', []],
      ['qa', []],
    ]);
    for (const char of ranked) {
      const zone = classifyInteriorZone(char);
      byZone.get(zone)?.push(char);
    }
    chosen = [];
    const seen = new Set<string>();
    // Always include selected or active characters first.
    for (const char of ranked) {
      const state = resolveTruthfulAgentState(projectionById.get(char.agent_id), streamHealth);
      if (char.agent_handle === selectedAgentHandle || state.isActive) {
        if (chosen.length < MAX_FLOORPLAN_CHARACTERS && !seen.has(char.agent_id)) {
          chosen.push(char);
          seen.add(char.agent_id);
        }
      }
    }
    // Round-robin across the 4 zones to guarantee architectural balance.
    const zoneOrder: InteriorZoneKey[] = ['executive', 'architecture', 'engineering', 'qa'];
    let progress = true;
    while (chosen.length < MAX_FLOORPLAN_CHARACTERS && progress) {
      progress = false;
      for (const zone of zoneOrder) {
        if (chosen.length >= MAX_FLOORPLAN_CHARACTERS) break;
        const bucket = byZone.get(zone) ?? [];
        const next = bucket.find((item) => !seen.has(item.agent_id));
        if (next) {
          chosen.push(next);
          seen.add(next.agent_id);
          progress = true;
        }
      }
    }
  }

  // Deterministic slot assignment per zone with overflow across remaining slots.
  const usedSlots = new Map<InteriorZoneKey, number>([
    ['executive', 0],
    ['architecture', 0],
    ['engineering', 0],
    ['qa', 0],
  ]);

  const zoneByKey = new Map<InteriorZoneKey, InteriorZoneConfig>(
    INTERIOR_ZONES.map((zone) => [zone.key, zone]),
  );

  const allocateSlot = (preferred: InteriorZoneKey): { zone: InteriorZoneKey; x: number; y: number } => {
    const order: InteriorZoneKey[] = [
      preferred,
      ...INTERIOR_ZONES.map((z) => z.key).filter((key) => key !== preferred),
    ];
    for (const zoneKey of order) {
      const zoneConfig = zoneByKey.get(zoneKey);
      if (!zoneConfig) continue;
      const used = usedSlots.get(zoneKey) ?? 0;
      const slot = zoneConfig.slots[used];
      if (slot) {
        usedSlots.set(zoneKey, used + 1);
        return { zone: zoneKey, x: slot.x, y: slot.y };
      }
    }
    return { zone: preferred, x: 50, y: 50 };
  };

  return chosen.map((character) => {
    const preferredZone = classifyInteriorZone(character);
    const allocated = allocateSlot(preferredZone);
    return {
      character,
      zone: allocated.zone,
      x: allocated.x,
      y: allocated.y,
    };
  });
}

/**
 * Evidence-gated handoff arcs between two characters that are both on the stage.
 * Never draws an arc for an interaction whose ends are not placed.
 */
export function placeActiveArcs(
  projection: VisualStateProjection,
  placed: readonly StagePoint[],
): ActiveArc[] {
  const byAgentId = new Map(placed.map((entry) => [entry.character.agent_id, entry]));
  const arcs: ActiveArc[] = [];
  for (const interaction of getRenderableActiveInteractions(projection)) {
    const source = byAgentId.get(interaction.source_agent_id);
    const target = byAgentId.get(interaction.target_agent_id);
    if (source && target) arcs.push({ interaction, source, target });
  }
  return arcs;
}

/** Concept A interior stage size (software-interior-stage.jpg), used when a scene omits the unit bounds. */
const DEPARTMENT_STAGE_FALLBACK = { width: 1376, height: 768 } as const;
/** Horizontal spacing, in stage percent, between agents who share one workstation. */
const SHARED_WORKSTATION_SPACING = 7;

export interface DepartmentWorkstation {
  location: WorldSceneLocation;
  /** Active agents whose primary position is this workstation, as the scene reports them. */
  occupants: WorldSceneCharacter[];
  /** Workstation centre in stage percent, or null when the scene places it outside the stage. */
  center: { x: number; y: number } | null;
}

export interface DepartmentWorkspaceLayout {
  unit: WorldSceneLocation | undefined;
  workstations: DepartmentWorkstation[];
  /** Characters drawn on the floorplan, each at its own workstation. */
  placed: StagePoint[];
  /** Characters whose home location is not a workstation of this scene; listed, never given a seat. */
  unseated: WorldSceneCharacter[];
}

/**
 * Lays out a `department_workspace` scene strictly from its own locations: the
 * org unit location is the stage, every workstation location (one per position)
 * keeps the scene's coordinates, and characters sit at their `home_location_id`.
 */
export function layoutDepartmentWorkspace(scene: WorldScene): DepartmentWorkspaceLayout {
  const unit = scene.locations.find((loc) => loc.entity_type === 'org_unit');
  const originX = unit?.coords.x ?? 0;
  const originY = unit?.coords.y ?? 0;
  const stageWidth = unit?.bounds.width || DEPARTMENT_STAGE_FALLBACK.width;
  const stageHeight = unit?.bounds.height || DEPARTMENT_STAGE_FALLBACK.height;

  const occupantsByLocation = new Map<string, WorldSceneCharacter[]>();
  for (const character of scene.characters) {
    const list = occupantsByLocation.get(character.home_location_id) ?? [];
    list.push(character);
    occupantsByLocation.set(character.home_location_id, list);
  }

  const workstations: DepartmentWorkstation[] = scene.locations
    .filter((loc) => loc.entity_type === 'workstation')
    .map((location) => {
      const left = location.coords.x - originX;
      const top = location.coords.y - originY;
      const fits =
        left >= 0 &&
        top >= 0 &&
        left + location.bounds.width <= stageWidth &&
        top + location.bounds.height <= stageHeight;
      const occupants = [...(occupantsByLocation.get(location.location_id) ?? [])].sort((a, b) =>
        a.agent_handle.localeCompare(b.agent_handle),
      );
      return {
        location,
        occupants,
        center: fits
          ? {
              x: ((left + location.bounds.width / 2) / stageWidth) * 100,
              y: ((top + location.bounds.height / 2) / stageHeight) * 100,
            }
          : null,
      };
    });

  const placed: StagePoint[] = [];
  const seated = new Set<string>();
  for (const workstation of workstations) {
    const count = workstation.occupants.length;
    workstation.occupants.forEach((character, idx) => {
      seated.add(character.agent_id);
      if (workstation.center) {
        placed.push({
          character,
          x: workstation.center.x + (idx - (count - 1) / 2) * SHARED_WORKSTATION_SPACING,
          y: workstation.center.y,
        });
      }
    });
  }

  return {
    unit,
    workstations,
    placed,
    unseated: scene.characters.filter((character) => !seated.has(character.agent_id)),
  };
}

export type WorkLaneKey = 'intake' | 'running' | 'review' | 'delivered' | 'blocked';

export interface WorkLaneDefinition {
  key: WorkLaneKey;
  title: string;
  states: readonly WorkOrderState[];
  tone: BadgeTone;
}

export const WORK_ORDER_LANES: readonly WorkLaneDefinition[] = [
  {
    key: 'intake',
    title: 'Intake & Approved',
    states: ['draft', 'clarifying', 'ready', 'approved', 'queued'],
    tone: 'neutral',
  },
  {
    key: 'running',
    title: 'Running',
    states: ['running'],
    tone: 'success',
  },
  {
    key: 'review',
    title: 'Review & Rework',
    states: ['review', 'rework_required'],
    tone: 'accent',
  },
  {
    key: 'delivered',
    title: 'Accepted & Delivered',
    states: ['accepted', 'delivered'],
    tone: 'outline',
  },
  {
    key: 'blocked',
    title: 'Blocked & Failed',
    states: ['blocked', 'failed', 'rejected', 'cancelled'],
    tone: 'warning',
  },
];

/** Closed Work Order states; every other state is current (mirrors core-api's open states). */
const CLOSED_WORK_ORDER_STATES: ReadonlySet<WorkOrderState> = new Set<WorkOrderState>([
  'accepted',
  'delivered',
  'rejected',
  'cancelled',
]);

export function isCurrentWorkOrder(state: WorkOrderState): boolean {
  return !CLOSED_WORK_ORDER_STATES.has(state);
}

export function formatWorkOrderState(state: WorkOrderState): string {
  return state.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

export function workOrderTone(state: WorkOrderState): BadgeTone {
  switch (state) {
    case 'running':
      return 'success';
    case 'review':
      return 'accent';
    case 'rework_required':
    case 'blocked':
      return 'warning';
    case 'failed':
    case 'rejected':
      return 'danger';
    case 'accepted':
    case 'delivered':
      return 'outline';
    default:
      return 'neutral';
  }
}

export function matchesSearch(query: string, ...fields: Array<string | null | undefined>): boolean {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return true;
  return fields.some((field) => field?.toLowerCase().includes(trimmed) ?? false);
}

export function findDefaultCompanyKey(companies: readonly CompanySummary[]): string {
  const software = companies.find((c) => c.key === 'software');
  if (software) return software.key;
  const firstSubsidiary = companies.find((c) => c.kind === 'subsidiary');
  if (firstSubsidiary) return firstSubsidiary.key;
  return companies[0]?.key ?? 'software';
}

export function findWorkOrderById(
  workOrders: readonly WorkOrderSummary[],
  workOrderId: string | null | undefined,
): WorkOrderSummary | undefined {
  if (!workOrderId) return undefined;
  return workOrders.find((wo) => wo.id === workOrderId);
}
