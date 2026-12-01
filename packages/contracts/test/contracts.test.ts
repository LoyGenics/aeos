import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { parse as parseYaml } from "yaml";
import { describe, expect, it } from "vitest";
import { digestOf, scanSecrets } from "../src/index.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = join(root, "..", "..");
const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const readYaml = (path: string) => parseYaml(readFileSync(path, "utf8"));

function listSchemas(dir = join(root, "schemas")): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return listSchemas(path);
    return entry.name.endsWith(".schema.json") ? [path] : [];
  });
}

function compiler() {
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  addFormats(ajv);
  return ajv;
}

const schemaFor = (stem: string) => {
  const match = listSchemas().find((p) => basename(p) === `${stem}.schema.json`);
  if (!match) throw new Error(`no schema ${stem}`);
  return readJson(match);
};

describe("JSON Schemas", () => {
  it.each(listSchemas().map((p) => [p.replace(`${root}/`, ""), p]))("%s compiles in strict mode", (_name, path) => {
    expect(() => compiler().compile(readJson(path))).not.toThrow();
  });
});

describe("examples", () => {
  const examplesDir = join(root, "examples");
  const groups = readdirSync(examplesDir).filter((d) => d !== "invalid" && d !== "invariant-violations");

  it.each(groups)("valid examples for %s pass", (stem) => {
    const validate = compiler().compile(schemaFor(stem));
    for (const file of readdirSync(join(examplesDir, stem))) {
      const ok = validate(readJson(join(examplesDir, stem, file)));
      expect(validate.errors ?? [], `${stem}/${file}`).toEqual([]);
      expect(ok).toBe(true);
    }
  });

  const invalidDir = join(examplesDir, "invalid");
  const invalidGroups = existsSync(invalidDir) ? readdirSync(invalidDir) : [];
  it.each(invalidGroups)("invalid examples for %s are rejected", (stem) => {
    const validate = compiler().compile(schemaFor(stem));
    const expectedPath = existsSync(join(invalidDir, stem, "expected.json")) ? readJson(join(invalidDir, stem, "expected.json")) : {};
    for (const file of readdirSync(join(invalidDir, stem)).filter((f) => f !== "expected.json")) {
      expect(validate(readJson(join(invalidDir, stem, file))), `${stem}/${file}`).toBe(false);
      const path = expectedPath[file];
      if (path !== undefined) {
        // the rejection must come from the rule the example is about, not an incidental error
        expect(validate.errors?.map((e) => e.instancePath), `${stem}/${file}`).toContainEqual(expect.stringMatching(new RegExp(`^${path.replace(/[/]/g, "\\/")}`)));
      }
    }
  });
});

describe("organization data files", () => {
  it("the v0.3 blueprint conforms to aeos.org-blueprint/v1", () => {
    const validate = compiler().compile(schemaFor("org-blueprint.v1"));
    const ok = validate(readYaml(join(repoRoot, "organization/blueprints/aeos-org-blueprint.v0.3.0.yaml")));
    expect(validate.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
  });

  it("the standards registry conforms to aeos.standards-registry/v1", () => {
    const validate = compiler().compile(schemaFor("standards-registry.v1"));
    const ok = validate(readYaml(join(repoRoot, "governance/standards/registry.v1.yaml")));
    expect(validate.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
  });

  it("the role catalog conforms to aeos.role-catalog/v1", () => {
    const validate = compiler().compile(schemaFor("role-catalog.v1"));
    const ok = validate(readYaml(join(repoRoot, "organization/roles/role-catalog.v1.yaml")));
    expect(validate.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
  });
});

describe("work order lifecycle", () => {
  const lifecycle = readJson(join(root, "schemas/work/work-order-lifecycle.v1.json"));
  const states = Object.keys(lifecycle.states);
  const workOrderStates: string[] = schemaFor("work-order.v1").properties.state.enum;

  it("uses exactly the states allowed by the Work Order schema", () => {
    expect([...states].sort()).toEqual([...workOrderStates].sort());
  });

  it("only references declared states", () => {
    for (const t of lifecycle.transitions) {
      expect(states, JSON.stringify(t)).toContain(t.from);
      expect(states, JSON.stringify(t)).toContain(t.to);
    }
  });

  it("has no transitions out of terminal states", () => {
    expect(lifecycle.transitions.filter((t: { from: string }) => lifecycle.terminal.includes(t.from))).toEqual([]);
  });

  it("can reach a terminal state from every state (no dead ends)", () => {
    const next = new Map<string, string[]>();
    for (const t of lifecycle.transitions) next.set(t.from, [...(next.get(t.from) ?? []), t.to]);
    for (const start of states) {
      const seen = new Set([start]);
      const queue = [start];
      let reachesTerminal = lifecycle.terminal.includes(start);
      while (queue.length && !reachesTerminal) {
        for (const to of next.get(queue.shift()!) ?? []) {
          if (lifecycle.terminal.includes(to)) reachesTerminal = true;
          if (!seen.has(to)) {
            seen.add(to);
            queue.push(to);
          }
        }
      }
      expect(reachesTerminal, start).toBe(true);
    }
  });

  it("every non-terminal state can be cancelled or rejected except review/accepted", () => {
    const exits = new Set(
      lifecycle.transitions.filter((t: { to: string }) => ["cancelled", "rejected"].includes(t.to)).map((t: { from: string }) => t.from),
    );
    const expectedWithoutExit = ["review", "accepted", ...lifecycle.terminal];
    for (const s of states.filter((s) => !expectedWithoutExit.includes(s))) expect(exits.has(s), s).toBe(true);
  });
});

describe("customer request lifecycle (ADR-0025)", () => {
  const lifecycle = readJson(join(root, "schemas/work/customer-request-lifecycle.v1.json"));
  const states = Object.keys(lifecycle.states);
  const eventSchema = schemaFor("customer_request.state_changed.v1");

  it("uses exactly the states and events of the customer_request.state_changed event", () => {
    expect([...states].sort()).toEqual([...eventSchema.properties.to_state.enum].sort());
    expect([...states].sort()).toEqual([...eventSchema.properties.from_state.enum].sort());
    const events = [...new Set(lifecycle.transitions.map((t: { event: string }) => t.event))].sort();
    expect(events).toEqual([...eventSchema.properties.event.enum].sort());
  });

  it("only references declared states; terminal and final states are declared", () => {
    expect(states).toContain(lifecycle.initial);
    for (const s of [...lifecycle.final, ...lifecycle.terminal]) expect(states).toContain(s);
    for (const t of lifecycle.transitions) {
      expect(states, JSON.stringify(t)).toContain(t.from);
      expect(states, JSON.stringify(t)).toContain(t.to);
    }
  });

  it("has no transitions out of terminal states", () => {
    expect(lifecycle.transitions.filter((t: { from: string }) => lifecycle.terminal.includes(t.from))).toEqual([]);
  });

  it("reaches delivered or declined from every state", () => {
    const next = new Map<string, string[]>();
    for (const t of lifecycle.transitions) next.set(t.from, [...(next.get(t.from) ?? []), t.to]);
    for (const start of states) {
      const seen = new Set([start]);
      const queue = [start];
      let reachesFinal = lifecycle.final.includes(start);
      while (queue.length && !reachesFinal) {
        for (const to of next.get(queue.shift()!) ?? []) {
          if (lifecycle.final.includes(to)) reachesFinal = true;
          if (!seen.has(to)) {
            seen.add(to);
            queue.push(to);
          }
        }
      }
      expect(reachesFinal, start).toBe(true);
    }
  });

  it("only a plan decision moves a request to planned, and declining always needs a reason", () => {
    const toPlanned = lifecycle.transitions.filter((t: { to: string }) => t.to === "planned");
    expect(toPlanned.map((t: { via?: string }) => t.via)).toEqual(["plan_decision"]);
    for (const t of lifecycle.transitions.filter((t: { event: string }) => t.event === "decline")) {
      expect(t.requires_reason, JSON.stringify(t)).toBe(true);
      expect(t.human_only, JSON.stringify(t)).toBe(true);
    }
  });
});

describe("capability packages and profiles (ADR-0029)", () => {
  const packageDir = join(root, "examples/capability-package.v1");
  const packages: Array<[string, Record<string, any>]> = readdirSync(packageDir).map((f) => [f, readJson(join(packageDir, f))]);
  const withoutDigest = (doc: Record<string, unknown>) => Object.fromEntries(Object.entries(doc).filter(([key]) => key !== "digest"));

  it.each(packages)("%s carries the canonical digest of its content and of each lesson", (_file, doc) => {
    expect(digestOf(withoutDigest(doc))).toBe(doc.digest);
    for (const lesson of doc.lessons) expect(digestOf(lesson.content)).toBe(lesson.content_digest);
  });

  it("any change to a package breaks its digest (tampering is detectable)", () => {
    const [, doc] = packages[0];
    const tampered = structuredClone(doc);
    tampered.scope = "enterprise";
    expect(digestOf(withoutDigest(tampered))).not.toBe(doc.digest);
  });

  it("valid packages carry no credential-looking text; a schema-valid package with a secret is caught by scanSecrets", () => {
    for (const [file, doc] of packages) expect(scanSecrets(doc, file), file).toEqual([]);
    const leaked = structuredClone(packages.find(([file]) => file === "portable-registry-skill.json")![1]);
    leaked.lessons[0].content.mechanism = `Export ANTHROPIC_API_KEY=${"sk-ant-"}${"x".repeat(24)} before running.`;
    const validate = compiler().compile(schemaFor("capability-package.v1"));
    expect(validate(leaked)).toBe(true);
    expect(scanSecrets(leaked, "package").map((p) => p.code)).toContain("secret.detected");
  });

  it("profile and package describe the environment fingerprint with the same fields", () => {
    const strip = (def: { required: string[]; properties: Record<string, Record<string, unknown>> }) => ({
      required: def.required,
      properties: Object.fromEntries(Object.entries(def.properties).map(([k, v]) => [k, { ...v, description: undefined }])),
    });
    expect(strip(schemaFor("agent-capability-profile.v1").$defs.environmentFingerprint)).toEqual(
      strip(schemaFor("capability-package.v1").$defs.environmentFingerprint),
    );
  });

  it("skill and transfer events use the statuses of the profile and of transfers", () => {
    const skillEvent = schemaFor("agent_skill.status_changed.v1");
    const profileStatuses: string[] = schemaFor("agent-capability-profile.v1").properties.skills.items.properties.status.enum;
    expect([...skillEvent.properties.to_status.enum].sort()).toEqual([...profileStatuses, "revoked"].sort());
    expect(skillEvent.properties.from_status.enum).toEqual([...skillEvent.properties.to_status.enum, null]);
    const transferEvent = schemaFor("capability_transfer.state_changed.v1");
    expect(transferEvent.properties.from_status.enum).toEqual([...transferEvent.properties.to_status.enum, null]);
  });
});

describe("OpenAPI document", () => {
  const doc = readYaml(join(root, "openapi/core-api.v1.yaml"));

  it("is OpenAPI 3.1 and every $ref resolves", () => {
    expect(doc.openapi).toBe("3.1.0");
    const refs = JSON.stringify(doc).match(/"#\/components\/[^"]+"/g) ?? [];
    for (const ref of new Set(refs)) {
      const path = ref.slice(3, -1).split("/");
      let node: unknown = doc;
      for (const segment of path) node = (node as Record<string, unknown>)?.[segment];
      expect(node, ref).toBeDefined();
    }
  });

  it("declares a problem+json body for every error response", () => {
    for (const [name, response] of Object.entries<{ content?: Record<string, unknown> }>(doc.components.responses)) {
      expect(Object.keys(response.content ?? {}), name).toEqual(["application/problem+json"]);
    }
  });

  it("shares one data classification vocabulary across Work Orders, AI connections and episodes (ADR-0040)", () => {
    const vocabulary = ["internal", "confidential", "restricted"];
    expect(doc.components.schemas.DataClassification.enum).toEqual(vocabulary);
    expect(doc.components.schemas.AiConnection.properties.max_data_classification.enum).toEqual(vocabulary);
    expect(schemaFor("work-order.v1").properties.data_classification.enum).toEqual(vocabulary);
    expect(schemaFor("experience-episode.v1").properties.access.properties.classification.enum).toEqual(vocabulary);
    expect(doc.components.schemas.WorkOrderSummary.required).toContain("data_classification");
    expect(doc.components.schemas.ExperienceLesson.required).toEqual(expect.arrayContaining(["source_classification", "evidence_retain_until", "evidence_expired"]));
  });
});
