/**
 * Experience contracts: every valid fixture satisfies the reference invariants
 * (src/experience.ts), and every case in examples/invariant-violations/ is
 * schema-valid but yields exactly its expected invariant codes. The same
 * fixtures are the acceptance suite for the Ruby port (Milestone 3).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { checkEpisode, checkExecutionMetadata, checkPrediction, digestOf, sealDigest, type InvariantProblem } from '../src/index.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const examples = join(root, 'examples');
const read = (path: string) => JSON.parse(readFileSync(join(examples, path), 'utf8'));
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv);
const schema = (name: string) => ajv.compile(JSON.parse(readFileSync(join(root, 'schemas/experience', `${name}.schema.json`), 'utf8')));
const validators = { prediction: schema('impact-prediction.v1'), metadata: schema('execution-metadata.v1'), episode: schema('experience-episode.v1') };
const codes = (problems: InvariantProblem[]) => [...new Set(problems.map((p) => p.code))].sort();
const files = (dir: string) => readdirSync(join(examples, dir)).filter((f) => f !== 'expected.json');

const predictions = files('impact-prediction.v1').map((f) => read(`impact-prediction.v1/${f}`));
const metadata = files('execution-metadata.v1').map((f) => read(`execution-metadata.v1/${f}`));

describe('valid fixtures satisfy every invariant', () => {
  it.each(predictions.map((p) => [p.id, p]))('prediction %s', (_id, prediction) => {
    expect(checkPrediction(prediction)).toEqual([]);
  });
  it.each(metadata.map((m) => [m.execution_id, m]))('execution metadata %s', (_id, record) => {
    expect(checkExecutionMetadata(record)).toEqual([]);
  });
  it.each(files('experience-episode.v1'))('episode %s', (file) => {
    const episode = read(`experience-episode.v1/${file}`);
    expect(checkEpisode(episode, { predictions, metadata })).toEqual([]);
    expect(episode.data_origin).toBe('synthetic_fixture'); // fixtures can never pose as learning or evaluation data
  });
});

describe('the reference episode', () => {
  const episode = read('experience-episode.v1/chain-a-b-c.json');

  it('represents Problem → Action → Consequence → Repair → Consequence → Repair → independent verification', () => {
    expect(episode.timeline.map((s: Json) => s.kind)).toEqual(['action', 'observation', 'verification', 'repair', 'observation', 'repair', 'verification']);
    expect(episode.relations.filter((r: Json) => r.type === 'resolved_by').map((r: Json) => r.from.ref)).toEqual(['RG-1', 'RG-2']);
    expect(episode.outcome.verified_by).not.toBe(episode.timeline[0].actor);
  });

  it('scores the sealed prediction against what happened', () => {
    expect(episode.prediction_assessments.map((a: Json) => [a.ref.split('#')[1] ?? a.ref, a.result])).toEqual([
      ['PE-1', 'materialized'],
      ['PE-2', 'materialized'],
      ['RG-2', 'unpredicted'],
    ]);
  });

  it('keeps an untested root-cause idea as a hypothesis, not a supported claim', () => {
    expect(episode.relations.find((r: Json) => r.id === 'R-6')).toMatchObject({ type: 'hypothesized_cause_of', evidence_level: 'hypothesis' });
  });

  it('pins every record it depends on', () => {
    expect(episode.seal.digest).toBe(sealDigest(episode));
    expect(episode.predictions[0].digest).toBe(predictions[0].seal.digest);
    for (const ref of episode.executions) expect(ref.metadata_digest).toBe(digestOf(metadata.find((m) => m.execution_id === ref.execution_id)));
  });
});

describe('invariant violations', () => {
  const stems = ['impact-prediction.v1', 'execution-metadata.v1', 'experience-episode.v1'] as const;
  for (const stem of stems) {
    const dir = `invariant-violations/${stem}`;
    const expected: Record<string, string[]> = read(`${dir}/expected.json`);
    it.each(files(dir))(`${stem}: %s`, (file) => {
      const fixture = read(`${dir}/${file}`);
      let problems: InvariantProblem[];
      if (stem === 'impact-prediction.v1') {
        expect(validators.prediction(fixture.prediction), JSON.stringify(validators.prediction.errors)).toBe(true);
        problems = checkPrediction(fixture.prediction);
      } else if (stem === 'execution-metadata.v1') {
        expect(validators.metadata(fixture.metadata), JSON.stringify(validators.metadata.errors)).toBe(true);
        problems = checkExecutionMetadata(fixture.metadata);
      } else {
        expect(validators.episode(fixture.episode), JSON.stringify(validators.episode.errors)).toBe(true);
        for (const p of fixture.predictions) expect(validators.prediction(p), JSON.stringify(validators.prediction.errors)).toBe(true);
        for (const m of fixture.metadata) expect(validators.metadata(m), JSON.stringify(validators.metadata.errors)).toBe(true);
        problems = checkEpisode(fixture.episode, { predictions: fixture.predictions, metadata: fixture.metadata });
      }
      expect(codes(problems), problems.map((p) => p.message).join('\n')).toEqual(expected[file]);
    });
    it(`${stem}: expected.json lists exactly the fixture files`, () => {
      expect(Object.keys(expected).sort()).toEqual(files(dir).sort());
    });
  }
});
