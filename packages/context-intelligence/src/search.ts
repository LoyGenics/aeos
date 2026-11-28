import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, posix, relative, resolve, sep } from 'node:path';
import { sha256Hex } from '@aeos/contracts';
import { estimateTokens } from './schema.ts';

export type CodeMatchKind =
  | 'exact'
  | 'keyword'
  | 'symbol_definition'
  | 'path'
  | 'import_dependency'
  | 'companion_test'
  | 'git_recent';

export interface RepositorySearchQuery {
  /** Exact literal substrings to match (case-sensitive). */
  exact?: string[];
  /** Keywords to match across file contents and relative paths (case-insensitive). */
  keywords?: string[];
  /** Symbol names to locate definitions for across Ruby, TS/JS, Python, and Rust. */
  symbols?: string[];
  /** Optional relative paths to seed import-graph and companion-test discovery. */
  seedPaths?: string[];
  /** Optional relative path prefixes restricting primary search scope. */
  pathPrefixes?: string[];
  /** Whether to discover local relative imports / require_relative dependencies (default: true). */
  includeImports?: boolean;
  /** Maximum depth for import traversal (default: 1). */
  importDepth?: number;
  /** Whether to discover companion test files for matched source files (default: true). */
  includeTests?: boolean;
  /** Whether to read recent git log files (default: false). */
  includeGitHistory?: boolean;
  /** Number of recent commits to inspect when includeGitHistory is true (default: 10). */
  gitLogLimit?: number;
  /** Maximum number of slices returned (default: 20). */
  maxResults?: number;
  /** Maximum number of lines per extracted snippet (default: 80). */
  maxSnippetLines?: number;
  /** Context lines included before/after anchor matches when bounding snippets (default: 4). */
  contextLines?: number;
  /** Maximum file size in bytes eligible for text indexing (default: 512 KiB). */
  maxFileBytes?: number;
}

export interface CodeSlice {
  /** Repository-relative POSIX path. */
  path: string;
  /** 1-based starting line of the snippet. */
  startLine: number;
  /** 1-based inclusive ending line of the snippet. */
  endLine: number;
  /** Sorted unique 1-based line numbers matched inside the file. */
  matchLines: number[];
  /** Bounded snippet content. */
  content: string;
  /** Canonical SHA-256 digest (`sha256:<hex>`) of `content`. */
  digest: string;
  /** Estimated token count (`Math.ceil(utf8Bytes / 4)`). */
  estimatedTokens: number;
  /** Always `'estimated'` for byte-ratio token estimation. */
  measurement: 'estimated';
  /** True when the snippet covers only a bounded window of a longer file. */
  truncated: boolean;
  /** Deterministic relevance score (higher is more relevant). */
  score: number;
  /** Sorted match mechanisms that surfaced this slice. */
  matchKinds: CodeMatchKind[];
  /** Concise human-readable reason explaining why this slice was selected. */
  selectionReason: string;
  /** Short git HEAD revision if git history was inspected and available, else null. */
  gitRevision: string | null;
  /** Symbols whose definitions were matched in this file. */
  matchedSymbols: string[];
  /** Related matched paths that led here via import graph or companion test lookup. */
  relatedFrom: string[];
}

const IGNORED_DIRS: ReadonlySet<string> = new Set([
  '.git',
  'node_modules',
  'vendor',
  'dist',
  'tmp',
  'build',
  'coverage',
  '.bundle',
  '.next',
  '__pycache__',
  'target',
]);

const BINARY_EXTENSIONS: ReadonlySet<string> = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.bmp',
  '.pdf',
  '.zip',
  '.tar',
  '.gz',
  '.bz2',
  '.xz',
  '.7z',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.otf',
  '.mp3',
  '.mp4',
  '.mov',
  '.avi',
  '.wav',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.class',
  '.jar',
  '.pyc',
  '.o',
  '.a',
  '.wasm',
  '.sqlite',
  '.db',
  '.bin',
  '.lockb',
]);

const DEFAULT_MAX_RESULTS = 20;
const DEFAULT_MAX_SNIPPET_LINES = 80;
const DEFAULT_CONTEXT_LINES = 4;
const DEFAULT_MAX_FILE_BYTES = 512 * 1024;
const DEFAULT_GIT_LOG_LIMIT = 10;
const BINARY_SNIFF_BYTES = 8192;

interface IndexedFile {
  relPath: string;
  content: string;
  lines: string[];
}

interface CandidateMatch {
  file: IndexedFile;
  score: number;
  matchKinds: Set<CodeMatchKind>;
  matchLines: Set<number>;
  anchorLines: Set<number>;
  matchedSymbols: Set<string>;
  relatedFrom: Set<string>;
  directMatch: boolean;
}

/**
 * Deterministic-first codebase retrieval (Constitution v3.0 §9.3, ADR-0013).
 * Walks text files safely without spawning a shell or requiring a vector database.
 */
export function searchRepository(repoDir: string, query: RepositorySearchQuery = {}): CodeSlice[] {
  const rootDir = resolve(repoDir);
  if (!existsSync(rootDir) || !statSync(rootDir).isDirectory()) {
    throw new Error(`Repository directory does not exist: ${rootDir}`);
  }

  const maxResults = normalizePositiveInt(query.maxResults, DEFAULT_MAX_RESULTS);
  const maxSnippetLines = normalizePositiveInt(query.maxSnippetLines, DEFAULT_MAX_SNIPPET_LINES);
  const contextLines = normalizeNonNegativeInt(query.contextLines, DEFAULT_CONTEXT_LINES);
  const maxFileBytes = normalizePositiveInt(query.maxFileBytes, DEFAULT_MAX_FILE_BYTES);
  const includeImports = query.includeImports ?? true;
  const importDepth = normalizeNonNegativeInt(query.importDepth, 1);
  const includeTests = query.includeTests ?? true;
  const includeGitHistory = query.includeGitHistory ?? false;
  const gitLogLimit = normalizePositiveInt(query.gitLogLimit, DEFAULT_GIT_LOG_LIMIT);

  const exactTerms = normalizeTerms(query.exact);
  const keywords = normalizeTerms(query.keywords).map((k) => k.toLowerCase());
  const symbols = normalizeTerms(query.symbols);
  const seedPaths = normalizePaths(query.seedPaths);
  const pathPrefixes = normalizePaths(query.pathPrefixes);

  const files = walkRepositoryFiles(rootDir, maxFileBytes);
  const fileMap = new Map<string, IndexedFile>(files.map((f) => [f.relPath, f]));

  const candidates = new Map<string, CandidateMatch>();
  const ensureCandidate = (file: IndexedFile): CandidateMatch => {
    let entry = candidates.get(file.relPath);
    if (!entry) {
      entry = {
        file,
        score: 0,
        matchKinds: new Set<CodeMatchKind>(),
        matchLines: new Set<number>(),
        anchorLines: new Set<number>(),
        matchedSymbols: new Set<string>(),
        relatedFrom: new Set<string>(),
        directMatch: false,
      };
      candidates.set(file.relPath, entry);
    }
    return entry;
  };

  // 1. Seed paths
  for (const seedPath of seedPaths) {
    const file = fileMap.get(seedPath);
    if (!file) continue;
    const entry = ensureCandidate(file);
    entry.score += 50;
    entry.matchKinds.add('path');
    entry.directMatch = true;
  }

  // 2. Primary deterministic scan: symbol definitions, exact literals, keywords, path relevance
  const scopedFiles =
    pathPrefixes.length > 0
      ? files.filter((file) => pathPrefixes.some((prefix) => file.relPath === prefix || file.relPath.startsWith(prefix)))
      : files;

  const hasExplicitSearch = exactTerms.length > 0 || keywords.length > 0 || symbols.length > 0 || seedPaths.length > 0;

  for (const file of scopedFiles) {
    let score = 0;
    const matchKinds = new Set<CodeMatchKind>();
    const matchLines = new Set<number>();
    const anchorLines = new Set<number>();
    const matchedSymbols = new Set<string>();

    // Symbol definition lookup (highest precision)
    if (symbols.length > 0) {
      for (const sym of symbols) {
        const defLines = findSymbolDefinitionLines(file.relPath, file.lines, sym);
        if (defLines.length > 0) {
          score += 80;
          matchKinds.add('symbol_definition');
          matchedSymbols.add(sym);
          for (const ln of defLines) {
            matchLines.add(ln);
            anchorLines.add(ln);
          }
        }
      }
    }

    // Exact literal search (case-sensitive)
    if (exactTerms.length > 0) {
      let extraLineHits = 0;
      for (const term of exactTerms) {
        let termMatched = false;
        for (let i = 0; i < file.lines.length; i += 1) {
          const line = file.lines[i] ?? '';
          if (line.includes(term)) {
            if (!termMatched) {
              score += 40;
              termMatched = true;
            } else if (extraLineHits < 5) {
              score += 4;
              extraLineHits += 1;
            }
            matchKinds.add('exact');
            matchLines.add(i + 1);
            if (anchorLines.size === 0) anchorLines.add(i + 1);
          }
        }
      }
    }

    // Keyword search (case-insensitive in path + content)
    if (keywords.length > 0) {
      const pathLower = file.relPath.toLowerCase();
      let matchedKeywordCount = 0;
      let extraLineHits = 0;

      for (const kw of keywords) {
        let kwMatchedHere = false;
        if (pathLower.includes(kw)) {
          score += 18;
          matchKinds.add('path');
          kwMatchedHere = true;
        }
        let contentMatched = false;
        for (let i = 0; i < file.lines.length; i += 1) {
          const line = file.lines[i] ?? '';
          if (line.toLowerCase().includes(kw)) {
            if (!contentMatched) {
              score += 20;
              contentMatched = true;
              kwMatchedHere = true;
            } else if (extraLineHits < 6) {
              score += 2;
              extraLineHits += 1;
            }
            matchKinds.add('keyword');
            matchLines.add(i + 1);
          }
        }
        if (kwMatchedHere) matchedKeywordCount += 1;
      }

      if (keywords.length > 1 && matchedKeywordCount === keywords.length) {
        score += 15;
      }
    }

    if (score > 0) {
      const entry = ensureCandidate(file);
      entry.score += score;
      entry.directMatch = true;
      for (const kind of matchKinds) entry.matchKinds.add(kind);
      for (const ln of matchLines) entry.matchLines.add(ln);
      for (const ln of anchorLines) entry.anchorLines.add(ln);
      for (const sym of matchedSymbols) entry.matchedSymbols.add(sym);
    }
  }

  // 3. Import / dependency graph lookup (forward & reverse relative imports)
  const primaryPaths = [...candidates.values()].filter((c) => c.directMatch).map((c) => c.file.relPath);
  if (includeImports && importDepth > 0 && primaryPaths.length > 0) {
    const { forward, reverse } = buildImportGraph(files, fileMap);
    let frontier = [...primaryPaths];
    const visited = new Set<string>(primaryPaths);

    for (let depth = 1; depth <= importDepth && frontier.length > 0; depth += 1) {
      const nextFrontier: string[] = [];
      const forwardScore = Math.max(10, 26 - (depth - 1) * 8);
      const reverseScore = Math.max(8, 20 - (depth - 1) * 6);

      for (const sourcePath of frontier) {
        for (const targetPath of forward.get(sourcePath) ?? []) {
          const targetFile = fileMap.get(targetPath);
          if (!targetFile) continue;
          const entry = ensureCandidate(targetFile);
          if (!entry.directMatch) entry.score = Math.max(entry.score, forwardScore);
          else entry.score += 5;
          entry.matchKinds.add('import_dependency');
          entry.relatedFrom.add(sourcePath);
          if (!visited.has(targetPath)) {
            visited.add(targetPath);
            nextFrontier.push(targetPath);
          }
        }
        for (const importerPath of reverse.get(sourcePath) ?? []) {
          const importerFile = fileMap.get(importerPath);
          if (!importerFile) continue;
          const entry = ensureCandidate(importerFile);
          if (!entry.directMatch) entry.score = Math.max(entry.score, reverseScore);
          else entry.score += 4;
          entry.matchKinds.add('import_dependency');
          entry.relatedFrom.add(sourcePath);
          if (!visited.has(importerPath)) {
            visited.add(importerPath);
            nextFrontier.push(importerPath);
          }
        }
      }
      frontier = nextFrontier.sort(compareAscii);
    }
  }

  // 4. Companion test file discovery
  if (includeTests && primaryPaths.length > 0) {
    for (const sourcePath of primaryPaths) {
      const testPaths = discoverCompanionTests(sourcePath, fileMap);
      for (const testPath of testPaths) {
        const testFile = fileMap.get(testPath);
        if (!testFile) continue;
        const entry = ensureCandidate(testFile);
        if (!entry.directMatch) entry.score = Math.max(entry.score, 30);
        else entry.score += 6;
        entry.matchKinds.add('companion_test');
        entry.relatedFrom.add(sourcePath);
      }
    }
  }

  // 5. Optional recent git history signal (no shell; graceful fallback for non-git repos)
  let gitRevision: string | null = null;
  if (includeGitHistory) {
    const gitInfo = inspectRecentGitHistory(rootDir, gitLogLimit);
    gitRevision = gitInfo.revision;
    gitInfo.recentFiles.forEach((relPath, index) => {
      const file = fileMap.get(relPath);
      if (!file) return;
      const existing = candidates.get(relPath);
      const recencyBonus = Math.max(2, 12 - index);
      if (existing) {
        existing.score += recencyBonus;
        existing.matchKinds.add('git_recent');
      } else if (!hasExplicitSearch) {
        const entry = ensureCandidate(file);
        entry.score += recencyBonus;
        entry.matchKinds.add('git_recent');
      }
    });
  }

  // 6. Rank deterministically and emit bounded CodeSlices
  const ranked = [...candidates.values()]
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return compareAscii(a.file.relPath, b.file.relPath);
    })
    .slice(0, maxResults);

  return ranked.map((candidate) => buildCodeSlice(candidate, maxSnippetLines, contextLines, gitRevision));
}

/**
 * Inspects recent git commits safely using `spawnSync('git', ..., { shell: false })`.
 * Gracefully returns `{ revision: null, recentFiles: [] }` when `repoDir` is not a git repo or git fails.
 */
export function inspectRecentGitHistory(
  repoDir: string,
  limit: number = DEFAULT_GIT_LOG_LIMIT,
): { revision: string | null; recentFiles: string[] } {
  const rootDir = resolve(repoDir);
  const revResult = spawnSync('git', ['-C', rootDir, 'rev-parse', '--short', 'HEAD'], {
    encoding: 'utf8',
    shell: false,
    timeout: 5000,
  });
  if (revResult.error || revResult.status !== 0) {
    return { revision: null, recentFiles: [] };
  }
  const revision = revResult.stdout.trim() || null;

  const logResult = spawnSync(
    'git',
    ['-C', rootDir, 'log', '-n', String(Math.max(1, limit)), '--name-only', '--pretty=format:'],
    {
      encoding: 'utf8',
      shell: false,
      timeout: 5000,
    },
  );
  if (logResult.error || logResult.status !== 0) {
    return { revision, recentFiles: [] };
  }

  const seen = new Set<string>();
  const recentFiles: string[] = [];
  for (const rawLine of logResult.stdout.split(/\r?\n/)) {
    const cleaned = rawLine.trim().replace(/^\/+/, '');
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    recentFiles.push(cleaned);
  }
  return { revision, recentFiles };
}

// ------------------------------------------------------------------ file walking

function walkRepositoryFiles(rootDir: string, maxFileBytes: number): IndexedFile[] {
  const collected: IndexedFile[] = [];

  const visit = (dir: string): void => {
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => compareAscii(a.name, b.name));
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        visit(join(dir, entry.name));
        continue;
      }
      if (!entry.isFile()) continue;

      const absPath = join(dir, entry.name);
      const ext = extname(entry.name).toLowerCase();
      if (BINARY_EXTENSIONS.has(ext)) continue;

      let size: number;
      try {
        size = statSync(absPath).size;
      } catch {
        continue;
      }
      if (size > maxFileBytes) continue;

      let buffer: Buffer;
      try {
        buffer = readFileSync(absPath);
      } catch {
        continue;
      }
      if (isBinaryBuffer(buffer)) continue;

      const relPath = relative(rootDir, absPath).split(sep).join('/');
      const content = buffer.toString('utf8');
      const lines = content.length === 0 ? [''] : content.split(/\r?\n/);
      collected.push({ relPath, content, lines });
    }
  };

  visit(rootDir);
  return collected;
}

function isBinaryBuffer(buffer: Buffer): boolean {
  const inspectLen = Math.min(buffer.length, BINARY_SNIFF_BYTES);
  for (let i = 0; i < inspectLen; i += 1) {
    if (buffer[i] === 0) return true;
  }
  return false;
}

// ------------------------------------------------------------------ symbol definitions

function findSymbolDefinitionLines(relPath: string, lines: string[], symbol: string): number[] {
  const patterns = symbolPatternsForFile(relPath, symbol);
  const hits: number[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (patterns.some((pattern) => pattern.test(line))) {
      hits.push(i + 1);
    }
  }
  return hits;
}

function symbolPatternsForFile(relPath: string, symbol: string): RegExp[] {
  const escaped = escapeRegExp(symbol);
  const ext = extname(relPath).toLowerCase();

  const rubyPatterns = (): RegExp[] => [
    new RegExp(`^\\s*(?:class|module)\\s+(?:[A-Za-z0-9_]+::)*${escaped}\\b`),
    new RegExp(`^\\s*def\\s+(?:self\\.)?${escaped}(?:$|\\s|\\(|;)`),
  ];

  const tsJsPatterns = (): RegExp[] => [
    new RegExp(`^\\s*(?:export\\s+(?:default\\s+)?)?(?:declare\\s+)?(?:async\\s+)?function\\s+${escaped}\\b`),
    new RegExp(`^\\s*(?:export\\s+(?:default\\s+)?)?(?:declare\\s+)?(?:abstract\\s+)?class\\s+${escaped}\\b`),
    new RegExp(`^\\s*(?:export\\s+)?(?:declare\\s+)?(?:const|let|var)\\s+${escaped}\\b`),
    new RegExp(`^\\s*(?:export\\s+)?(?:declare\\s+)?interface\\s+${escaped}\\b`),
    new RegExp(`^\\s*(?:export\\s+)?(?:declare\\s+)?type\\s+${escaped}\\b`),
  ];

  const pythonPatterns = (): RegExp[] => [
    new RegExp(`^\\s*(?:async\\s+)?def\\s+${escaped}\\b`),
    new RegExp(`^\\s*class\\s+${escaped}\\b`),
  ];

  const rustPatterns = (): RegExp[] => [
    new RegExp(`^\\s*(?:pub(?:\\([^)]*\\))?\\s+)?(?:async\\s+)?(?:unsafe\\s+)?(?:const\\s+)?fn\\s+${escaped}\\b`),
    new RegExp(`^\\s*(?:pub(?:\\([^)]*\\))?\\s+)?struct\\s+${escaped}\\b`),
    new RegExp(`^\\s*(?:pub(?:\\([^)]*\\))?\\s+)?enum\\s+${escaped}\\b`),
    new RegExp(`^\\s*(?:pub(?:\\([^)]*\\))?\\s+)?(?:unsafe\\s+)?trait\\s+${escaped}\\b`),
  ];

  if (ext === '.rb' || ext === '.rake' || ext === '.gemspec') return rubyPatterns();
  if (['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'].includes(ext)) return tsJsPatterns();
  if (ext === '.py' || ext === '.pyi') return pythonPatterns();
  if (ext === '.rs') return rustPatterns();
  return [...tsJsPatterns(), ...rubyPatterns(), ...pythonPatterns(), ...rustPatterns()];
}

// ------------------------------------------------------------------ import graph

function buildImportGraph(
  files: IndexedFile[],
  fileMap: Map<string, IndexedFile>,
): { forward: Map<string, string[]>; reverse: Map<string, string[]> } {
  const forward = new Map<string, string[]>();
  const reverse = new Map<string, string[]>();

  for (const file of files) {
    const deps = extractLocalImports(file, fileMap);
    if (deps.length === 0) continue;
    forward.set(file.relPath, deps);
    for (const dep of deps) {
      const existing = reverse.get(dep);
      if (existing) existing.push(file.relPath);
      else reverse.set(dep, [file.relPath]);
    }
  }

  for (const list of reverse.values()) list.sort(compareAscii);
  return { forward, reverse };
}

function extractLocalImports(file: IndexedFile, fileMap: Map<string, IndexedFile>): string[] {
  const ext = extname(file.relPath).toLowerCase();
  const dir = posix.dirname(file.relPath);
  const resolved = new Set<string>();

  if (['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'].includes(ext)) {
    const patterns = [
      /\b(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"](\.[^'"]+)['"]/g,
      /\brequire\(\s*['"](\.[^'"]+)['"]\s*\)/g,
    ];
    for (const pattern of patterns) {
      for (const match of file.content.matchAll(pattern)) {
        const spec = match[1];
        if (!spec) continue;
        const target = resolveJsImport(dir, spec, fileMap);
        if (target && target !== file.relPath) resolved.add(target);
      }
    }
  } else if (ext === '.rb' || ext === '.rake') {
    const pattern = /\brequire_relative\s*\(?\s*['"]([^'"]+)['"]\s*\)?/g;
    for (const match of file.content.matchAll(pattern)) {
      const spec = match[1];
      if (!spec) continue;
      const target = resolveRubyRequireRelative(dir, spec, fileMap);
      if (target && target !== file.relPath) resolved.add(target);
    }
  } else if (ext === '.py') {
    const pattern = /^\s*from\s+(\.+)([A-Za-z0-9_.]*)\s+import\b/gm;
    for (const match of file.content.matchAll(pattern)) {
      const dots = match[1] ?? '.';
      const modulePart = match[2] ?? '';
      const target = resolvePythonRelativeImport(dir, dots.length, modulePart, fileMap);
      if (target && target !== file.relPath) resolved.add(target);
    }
  } else if (ext === '.rs') {
    const pattern = /^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+([A-Za-z0-9_]+)\s*;/gm;
    for (const match of file.content.matchAll(pattern)) {
      const modName = match[1];
      if (!modName) continue;
      const candidates = [
        normalizeRelativeJoin(dir, `${modName}.rs`),
        normalizeRelativeJoin(dir, `${modName}/mod.rs`),
      ];
      for (const candidate of candidates) {
        if (candidate && fileMap.has(candidate) && candidate !== file.relPath) {
          resolved.add(candidate);
          break;
        }
      }
    }
  }

  return [...resolved].sort(compareAscii);
}

function resolveJsImport(dir: string, spec: string, fileMap: Map<string, IndexedFile>): string | null {
  const base = normalizeRelativeJoin(dir, spec);
  if (!base) return null;
  if (fileMap.has(base)) return base;

  // Handle TypeScript ESM imports written with `.js` / `.mjs` / `.cjs` pointing to `.ts` / `.tsx`
  const jsExtMap: Record<string, string[]> = {
    '.js': ['.ts', '.tsx', '.js', '.jsx'],
    '.mjs': ['.mts', '.mjs'],
    '.cjs': ['.cts', '.cjs'],
  };
  const specExt = extname(base).toLowerCase();
  const mappedExts = jsExtMap[specExt];
  if (mappedExts) {
    const stem = base.slice(0, -specExt.length);
    for (const ext of mappedExts) {
      if (fileMap.has(stem + ext)) return stem + ext;
    }
  }

  const probeExts = ['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs'];
  for (const ext of probeExts) {
    if (fileMap.has(base + ext)) return base + ext;
  }
  for (const ext of probeExts) {
    const idx = `${base}/index${ext}`;
    if (fileMap.has(idx)) return idx;
  }
  return null;
}

function resolveRubyRequireRelative(dir: string, spec: string, fileMap: Map<string, IndexedFile>): string | null {
  const base = normalizeRelativeJoin(dir, spec);
  if (!base) return null;
  if (fileMap.has(base)) return base;
  if (!base.endsWith('.rb') && fileMap.has(`${base}.rb`)) return `${base}.rb`;
  return null;
}

function resolvePythonRelativeImport(
  dir: string,
  dotCount: number,
  modulePart: string,
  fileMap: Map<string, IndexedFile>,
): string | null {
  let baseDir = dir;
  for (let i = 1; i < dotCount; i += 1) {
    baseDir = posix.dirname(baseDir);
  }
  const relSegments = modulePart ? modulePart.split('.').join('/') : '';
  const target = normalizeRelativeJoin(baseDir, relSegments);
  if (!target) return null;
  if (fileMap.has(`${target}.py`)) return `${target}.py`;
  if (fileMap.has(`${target}/__init__.py`)) return `${target}/__init__.py`;
  return null;
}

function normalizeRelativeJoin(dir: string, rel: string): string | null {
  const joined = posix.normalize(dir === '.' ? rel : `${dir}/${rel}`);
  if (joined.startsWith('../') || joined === '..' || joined.startsWith('/')) return null;
  return joined.replace(/^\.\//, '');
}

// ------------------------------------------------------------------ companion test discovery

function discoverCompanionTests(sourcePath: string, fileMap: Map<string, IndexedFile>): string[] {
  const ext = extname(sourcePath).toLowerCase();
  const fileName = basename(sourcePath, ext);
  const dir = dirname(sourcePath) === '.' ? '' : dirname(sourcePath);

  if (isLikelyTestFile(sourcePath)) return [];

  const candidates = new Set<string>();
  const add = (candidate: string) => {
    const normalized = candidate.replace(/^\/+/, '').replace(/\/+/g, '/');
    if (normalized !== sourcePath && fileMap.has(normalized)) candidates.add(normalized);
  };

  if (['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs'].includes(ext)) {
    const testExts = ext.startsWith('.ts') || ext === '.mts' ? [ext, '.ts', '.tsx'] : [ext, '.js', '.jsx'];
    const mirroredDirs = mirrorSourceDirs(dir, ['src', 'lib'], ['test', 'tests']);
    for (const testExt of testExts) {
      add(joinPosix(dir, `${fileName}.test${testExt}`));
      add(joinPosix(dir, `${fileName}.spec${testExt}`));
      add(joinPosix(dir, '__tests__', `${fileName}.test${testExt}`));
      add(joinPosix(dir, '__tests__', `${fileName}.spec${testExt}`));
      for (const mDir of mirroredDirs) {
        add(joinPosix(mDir, `${fileName}.test${testExt}`));
        add(joinPosix(mDir, `${fileName}.spec${testExt}`));
      }
    }
  } else if (ext === '.rb') {
    const mirroredTestDirs = mirrorSourceDirs(dir, ['app', 'lib'], ['test']);
    const mirroredSpecDirs = mirrorSourceDirs(dir, ['app', 'lib'], ['spec']);
    add(joinPosix(dir, `${fileName}_test.rb`));
    add(joinPosix(dir, `${fileName}_spec.rb`));
    for (const mDir of mirroredTestDirs) add(joinPosix(mDir, `${fileName}_test.rb`));
    for (const mDir of mirroredSpecDirs) add(joinPosix(mDir, `${fileName}_spec.rb`));
  } else if (ext === '.py') {
    const mirroredDirs = mirrorSourceDirs(dir, ['src', 'app'], ['tests', 'test']);
    add(joinPosix(dir, `test_${fileName}.py`));
    add(joinPosix(dir, `${fileName}_test.py`));
    for (const mDir of mirroredDirs) {
      add(joinPosix(mDir, `test_${fileName}.py`));
      add(joinPosix(mDir, `${fileName}_test.py`));
    }
    add(joinPosix('tests', `test_${fileName}.py`));
    add(joinPosix('test', `test_${fileName}.py`));
  } else if (ext === '.rs') {
    add(joinPosix('tests', `${fileName}.rs`));
    add(joinPosix('tests', `${fileName}_test.rs`));
  }

  return [...candidates].sort(compareAscii);
}

function isLikelyTestFile(relPath: string): boolean {
  const lower = relPath.toLowerCase();
  return (
    /(?:^|\/)(?:test|tests|spec|__tests__)\//.test(lower) ||
    /\.(?:test|spec)\.[a-z0-9]+$/.test(lower) ||
    /_(?:test|spec)\.(?:rb|py|rs)$/.test(lower) ||
    /(?:^|\/)test_[^/]+\.py$/.test(lower)
  );
}

function mirrorSourceDirs(dir: string, sourceRoots: string[], testRoots: string[]): string[] {
  const out = new Set<string>();
  const segments = dir ? dir.split('/') : [];
  const first = segments[0];

  for (const testRoot of testRoots) {
    if (!dir) {
      out.add(testRoot);
      continue;
    }
    if (first && sourceRoots.includes(first)) {
      const rest = segments.slice(1).join('/');
      out.add(rest ? `${testRoot}/${rest}` : testRoot);
    }
    out.add(`${testRoot}/${dir}`);
  }
  return [...out];
}

function joinPosix(...parts: string[]): string {
  return parts.filter((p) => p.length > 0).join('/');
}

// ------------------------------------------------------------------ snippet extraction & formatting

function buildCodeSlice(
  candidate: CandidateMatch,
  maxSnippetLines: number,
  contextLines: number,
  gitRevision: string | null,
): CodeSlice {
  const { lines } = candidate.file;
  const sortedMatches = [...candidate.matchLines].sort((a, b) => a - b);
  const sortedAnchors = [...candidate.anchorLines].sort((a, b) => a - b);

  let startLine = 1;
  let endLine = lines.length;
  let truncated = false;

  if (lines.length > maxSnippetLines) {
    truncated = true;
    const anchor = sortedAnchors[0] ?? sortedMatches[0] ?? 1;
    startLine = Math.max(1, anchor - contextLines);
    endLine = Math.min(lines.length, startLine + maxSnippetLines - 1);
    if (endLine - startLine + 1 < maxSnippetLines) {
      startLine = Math.max(1, endLine - maxSnippetLines + 1);
    }
  }

  const snippet = lines.slice(startLine - 1, endLine).join('\n');
  const matchKinds = [...candidate.matchKinds].sort(compareAscii);
  const matchedSymbols = [...candidate.matchedSymbols].sort(compareAscii);
  const relatedFrom = [...candidate.relatedFrom].sort(compareAscii);

  return {
    path: candidate.file.relPath,
    startLine,
    endLine,
    matchLines: sortedMatches,
    content: snippet,
    digest: `sha256:${sha256Hex(snippet)}`,
    estimatedTokens: estimateTokens(snippet),
    measurement: 'estimated',
    truncated,
    score: candidate.score,
    matchKinds,
    selectionReason: formatSelectionReason(matchKinds, matchedSymbols, sortedMatches, relatedFrom),
    gitRevision,
    matchedSymbols,
    relatedFrom,
  };
}

function formatSelectionReason(
  matchKinds: CodeMatchKind[],
  matchedSymbols: string[],
  matchLines: number[],
  relatedFrom: string[],
): string {
  const parts: string[] = [];
  if (matchedSymbols.length > 0) {
    parts.push(`symbol definition (${matchedSymbols.join(', ')})`);
  }
  if (matchKinds.includes('exact')) parts.push('exact match');
  if (matchKinds.includes('keyword')) parts.push('keyword match');
  if (matchKinds.includes('path')) parts.push('path relevance');
  if (matchKinds.includes('companion_test') && relatedFrom.length > 0) {
    parts.push(`companion test for ${relatedFrom.join(', ')}`);
  }
  if (matchKinds.includes('import_dependency') && relatedFrom.length > 0) {
    parts.push(`import dependency linked to ${relatedFrom.join(', ')}`);
  }
  if (matchKinds.includes('git_recent')) parts.push('recent git history');

  const lineSummary =
    matchLines.length > 0
      ? ` at lines ${matchLines.slice(0, 5).join(', ')}${matchLines.length > 5 ? ', ...' : ''}`
      : '';

  const text = parts.length > 0 ? `Matched via ${parts.join('; ')}${lineSummary}.` : 'Selected by deterministic repository search.';
  return text.length >= 5 ? text : 'Matched repository file.';
}

// ------------------------------------------------------------------ utilities

function normalizeTerms(terms: string[] | undefined): string[] {
  if (!terms) return [];
  return [...new Set(terms.map((t) => t.trim()).filter((t) => t.length > 0))];
}

function normalizePaths(paths: string[] | undefined): string[] {
  if (!paths) return [];
  return [...new Set(paths.map((p) => p.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')).filter((p) => p.length > 0))];
}

function normalizePositiveInt(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isSafeInteger(value) || value < 1) return fallback;
  return value;
}

function normalizeNonNegativeInt(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isSafeInteger(value) || value < 0) return fallback;
  return value;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
