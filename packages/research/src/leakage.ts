import { readFileSync } from 'node:fs';
import { sha256Hex } from '@aeos/contracts';
import { detectDataLeakage } from '@aeos/intelligence';
import { fileAtRevision, trackedFiles, type Dataset } from './dataset.ts';
import { ORACLE_DIR } from './oracle.ts';

/**
 * Leakage checks (Constitution v3.0 §22.10, §23.2, §23.7). Each returns the
 * problems it found; the runner aborts the experiment on any of them, before
 * the affected run reaches a model (context checks) or before its outcome is
 * recorded (repository checks).
 */

export interface LeakageProblem {
  code:
    | 'oracle_text_in_context'
    | 'oracle_file_in_repository'
    | 'hidden_path_in_context'
    | 'experience_from_held_out_task'
    | 'experience_from_unlisted_task'
    | 'experience_not_from_earlier_task'
    | 'split_overlap';
  message: string;
}

function distinctiveLines(path: string): string[] {
  return readFileSync(path, 'utf8')
    .split('\n')
    .map((raw) => raw.trim())
    .filter((line) => line.length >= 24 && !line.startsWith('import ') && !line.startsWith('//') && !line.startsWith('*') && !line.startsWith('/**'));
}

/** Distinctive lines of hidden material (assertions, probe code) that appear in no agent-visible file. */
function fingerprints(dataset: Dataset, paths: ReadonlyArray<string>): string[] {
  const visible = new Set(
    dataset.files
      .filter((file) => file.path.startsWith('repo/') || file.path.startsWith('tasks/'))
      .flatMap((file) => distinctiveLines(`${dataset.root}/${file.path}`)),
  );
  return [...new Set(paths.flatMap((path) => distinctiveLines(path)))].filter((line) => !visible.has(line));
}

/** Oracle and probe files of every task (reference solutions are hidden too, but may legitimately resemble an agent's own fix). */
function hiddenTestFiles(dataset: Dataset): string[] {
  return dataset.tasks.flatMap((task) => [...task.hidden.checks.map((check) => check.path), ...task.hidden.probes.flatMap((probe) => Object.values(probe.files))]);
}

/**
 * Model inputs must not contain hidden oracle text, oracle file names or any
 * path into the dataset's hidden directory.
 */
export function checkContextForLeakage(dataset: Dataset, texts: ReadonlyArray<string>): LeakageProblem[] {
  const problems: LeakageProblem[] = [];
  const combined = texts.join('\n');
  const hiddenDir = `${dataset.root}/hidden`;
  if (combined.includes(hiddenDir) || combined.includes(ORACLE_DIR)) {
    problems.push({ code: 'hidden_path_in_context', message: 'A model input names the hidden dataset directory or the oracle directory.' });
  }
  for (const check of dataset.tasks.flatMap((task) => task.hidden.checks)) {
    if (combined.includes(check.id)) problems.push({ code: 'oracle_text_in_context', message: `A model input names oracle check ${check.id}.` });
  }
  for (const line of fingerprints(dataset, hiddenTestFiles(dataset))) {
    if (combined.includes(line)) {
      problems.push({ code: 'oracle_text_in_context', message: `A model input contains hidden test text: ${line.slice(0, 80)}` });
      break;
    }
  }
  return problems;
}

/** No revision an agent worked on may contain an oracle file (by path prefix or identical bytes). */
export function checkRepositoryForLeakage(dataset: Dataset, repoDir: string, revisions: ReadonlyArray<string>): LeakageProblem[] {
  const oracleDigests = new Set(dataset.tasks.flatMap((task) => task.hidden.checks.map((check) => sha256Hex(readFileSync(check.path)))));
  const problems: LeakageProblem[] = [];
  for (const revision of new Set(revisions)) {
    for (const path of trackedFiles(repoDir, revision)) {
      if (path.startsWith(`${ORACLE_DIR}/`)) {
        problems.push({ code: 'oracle_file_in_repository', message: `Revision ${revision.slice(0, 7)} tracks ${path}.` });
        continue;
      }
      if (path.endsWith('.mjs') && oracleDigests.has(sha256Hex(fileAtRevision(repoDir, revision, path)))) {
        problems.push({ code: 'oracle_file_in_repository', message: `Revision ${revision.slice(0, 7)} contains a copy of a hidden oracle at ${path}.` });
      }
    }
  }
  return problems;
}

/**
 * Controlled Experience Evaluation: injected experience may come only from the
 * manifest's memory-source tasks, never from a held-out task (reuses the
 * Research Lab's split-leakage detector).
 */
export function checkControlledExperienceSources(params: {
  devTaskIds: ReadonlyArray<string>;
  heldOutTaskIds: ReadonlyArray<string>;
  memorySourceTaskIds: ReadonlyArray<string>;
  injectedSourceTaskIds: ReadonlyArray<string>;
}): LeakageProblem[] {
  const problems: LeakageProblem[] = [];
  const split = detectDataLeakage({
    devTaskIds: params.devTaskIds,
    heldOutTaskIds: params.heldOutTaskIds,
    memorySourceTaskIds: [...params.memorySourceTaskIds, ...params.injectedSourceTaskIds],
  });
  if (split.devHeldOutOverlap.length > 0) {
    problems.push({ code: 'split_overlap', message: `Dev and held-out task sets overlap: ${split.devHeldOutOverlap.join(', ')}.` });
  }
  if (split.memoryHeldOutOverlap.length > 0) {
    problems.push({ code: 'experience_from_held_out_task', message: `Experience derived from held-out tasks: ${split.memoryHeldOutOverlap.join(', ')}.` });
  }
  const allowed = new Set(params.memorySourceTaskIds);
  const unlisted = [...new Set(params.injectedSourceTaskIds.filter((id) => !allowed.has(id)))];
  if (unlisted.length > 0) {
    problems.push({ code: 'experience_from_unlisted_task', message: `Experience derived from tasks outside memory_source_task_ids: ${unlisted.join(', ')}.` });
  }
  return problems;
}

/**
 * End-to-End Evolution Evaluation: experience accumulated in a stream may come
 * only from tasks completed earlier in the same stream (never the current or a later task).
 */
export function checkStreamExperienceSources(params: {
  streamOrder: ReadonlyArray<string>;
  currentTaskId: string;
  injectedSourceTaskIds: ReadonlyArray<string>;
}): LeakageProblem[] {
  const position = params.streamOrder.indexOf(params.currentTaskId);
  const late = [...new Set(params.injectedSourceTaskIds.filter((id) => params.streamOrder.indexOf(id) < 0 || params.streamOrder.indexOf(id) >= position))];
  return late.length > 0
    ? [{ code: 'experience_not_from_earlier_task', message: `Task ${params.currentTaskId} received experience from ${late.join(', ')}, which did not run earlier in the stream.` }]
    : [];
}
