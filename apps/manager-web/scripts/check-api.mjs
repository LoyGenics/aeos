#!/usr/bin/env node
// Fails when src/api/schema.d.ts is out of date with the OpenAPI contract.
// Regenerates the types into a temporary file with the exact `gen:api` command
// and compares the bytes.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8'));
const genCommand = pkg.scripts['gen:api'];
const committed = join(appDir, 'src/api/schema.d.ts');

const match = /^openapi-typescript\s+(.+?)\s+--output\s+(\S+)\s*$/.exec(genCommand);
if (!match) {
  console.error(`check:api: could not parse the gen:api script: ${genCommand}`);
  process.exit(2);
}
const [, argsBeforeOutput] = match;
const tempDir = mkdtempSync(join(tmpdir(), 'aeos-manager-web-api-'));
const regenerated = join(tempDir, 'schema.d.ts');

try {
  const bin = join(appDir, 'node_modules/.bin/openapi-typescript');
  execFileSync(bin, [...argsBeforeOutput.split(/\s+/), '--output', regenerated], {
    cwd: appDir,
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const expected = readFileSync(regenerated, 'utf8');
  let actual = '';
  try {
    actual = readFileSync(committed, 'utf8');
  } catch {
    // treated as drift below
  }
  if (expected !== actual) {
    console.error(
      'check:api: src/api/schema.d.ts is out of date with packages/contracts/openapi/core-api.v1.yaml.\n' +
        'Run `pnpm --filter @aeos/manager-web gen:api` and commit the result.',
    );
    process.exit(1);
  }
  console.log('check:api: src/api/schema.d.ts matches the OpenAPI contract.');
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
