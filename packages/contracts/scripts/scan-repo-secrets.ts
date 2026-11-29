// Fails when a tracked file contains something that looks like a real credential
// (threat model I3). Run: pnpm --filter @aeos/contracts scan:secrets
//
// Uses the provider-token, private-key, JWT and AEOS-token patterns from
// SECRET_PATTERNS. The generic assignment/URL patterns are meant for prompts and
// logs and would flag documented local development values (for example the
// docker compose PostgreSQL URL), so they are not used for the repository scan.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SECRET_PATTERNS } from '../src/experience.ts';

const REPO_SCAN_PATTERNS = new Set([
  'anthropic_api_key',
  'openai_api_key',
  'github_token',
  'slack_token',
  'aws_access_key',
  'jwt',
  'private_key',
  'aeos_api_token',
]);

/** Paths that intentionally contain fake credentials, with the reason. */
const ALLOWED: ReadonlyArray<{ prefix: string; reason: string }> = [
  { prefix: 'packages/contracts/examples/invalid/', reason: 'invalid-contract fixtures that must be rejected for carrying credentials' },
  { prefix: 'packages/contracts/examples/invariant-violations/', reason: 'fixtures the secret.detected invariant must reject (synthetic keys)' },
  { prefix: 'packages/contracts/scripts/generate-experience-fixtures.ts', reason: 'generates the invariant-violation fixtures above' },
  { prefix: 'packages/execution/test/', reason: 'redactor and adapter tests use fake tokens to prove redaction' },
  { prefix: 'packages/contracts/test/', reason: 'secret-detection tests use fake tokens' },
  { prefix: 'packages/intelligence/test/', reason: 'redaction tests use fake tokens' },
  { prefix: 'packages/context-intelligence/test/', reason: 'untrusted-content tests use fake tokens' },
  { prefix: 'services/core-api/test/', reason: 'invariant tests use fake tokens' },
];

const BINARY = /\.(png|jpe?g|gif|webp|ico|pdf|woff2?|ttf|otf|zip|gz)$/i;

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const files = execFileSync('git', ['ls-files', '-z'], { cwd: repoRoot, encoding: 'utf8' }).split('\0').filter(Boolean);
const patterns = SECRET_PATTERNS.filter((p) => REPO_SCAN_PATTERNS.has(p.name));

const findings: string[] = [];
let scanned = 0;
for (const file of files) {
  if (BINARY.test(file) || ALLOWED.some((a) => file.startsWith(a.prefix))) continue;
  let content: string;
  try {
    content = readFileSync(resolve(repoRoot, file), 'utf8');
  } catch {
    continue; // deleted in the working tree
  }
  if (content.includes('\0')) continue;
  scanned += 1;
  content.split('\n').forEach((line, index) => {
    for (const { name, pattern } of patterns) {
      // Report location and pattern only, never the matched value.
      if (pattern.test(line)) findings.push(`${file}:${index + 1} looks like a ${name}`);
    }
  });
}

if (findings.length > 0) {
  console.error(`Possible credentials in ${findings.length} place(s):\n  ${findings.join('\n  ')}`);
  console.error('Remove and rotate real credentials; add an allowlist entry with a reason only for intentional fakes.');
  process.exit(1);
}
console.log(`No credentials found in ${scanned} tracked text files (${ALLOWED.length} fixture paths allowlisted).`);
