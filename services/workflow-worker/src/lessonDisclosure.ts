import { ApplicationFailure } from '@temporalio/common';
import type { DataSensitivity, ExecutionMetadata } from '@aeos/execution';
import { CoreApiError, type CoreApiClient } from './coreApi.ts';
import { lessonAvailabilityProblem } from './memoryPolicy.ts';

/**
 * Continuous revocation (ADR-0031, amends ADR-0019): before every model call that places
 * the supplied context in a model input — business analyst, solution architect, impact
 * prediction, engineer session — the worker rereads the lesson index and stops the slice
 * with `LessonPinUnavailable` when a lesson the context pins was retired, revised,
 * contradicted, hidden from the worker, or became stale (core-api flag or the worker's
 * own clock past the review date). Nothing is sent to the model after a failed check.
 *
 * Remaining window: a change between the reread and the model process receiving its
 * input (one HTTP round trip plus a process start), and any change during a model call
 * already running — disclosed content cannot be withdrawn from a running session.
 */

export type LessonDisclosureStage = 'slice_start' | 'business_analyst' | 'solution_architect' | 'impact_prediction' | 'engineer_session';

export interface LessonDisclosureCheckRecord {
  stage: LessonDisclosureStage;
  at: string;
  pins: number;
}

export function createLessonDisclosureCheck(params: {
  coreApi: Pick<CoreApiClient, 'listLessons'>;
  pins: ReadonlyArray<ExecutionMetadata['harness']['experience_refs'][number]>;
  /** The requesting Work Order: core-api serves only lessons it may receive, and the worker rechecks (ADR-0040). */
  scope: { companyId: string; dataOrigin: 'production' | 'research'; workOrderKey: string; dataClassification: DataSensitivity };
  now?: () => Date;
  /** Receives every passed check (tests and diagnostics). */
  onChecked?: (record: LessonDisclosureCheckRecord) => void;
}): (stage: LessonDisclosureStage) => Promise<void> {
  const pins = params.pins.filter((ref) => ref.kind === 'lesson');
  const now = params.now ?? (() => new Date());
  return async (stage) => {
    const at = now().toISOString();
    if (pins.length > 0) {
      let lessons;
      try {
        lessons = new Map((await params.coreApi.listLessons(params.scope.workOrderKey)).map((lesson) => [lesson.id, lesson]));
      } catch (error) {
        if (error instanceof CoreApiError && error.permanent) throw ApplicationFailure.nonRetryable(error.message, 'CoreApiRejection');
        throw error;
      }
      for (const pin of pins) {
        const lesson = lessons.get(pin.id);
        const problem = lesson ? lessonAvailabilityProblem(lesson, { ...params.scope, now: at }) : 'no longer visible to the worker';
        const changed = lesson && (pin.version !== lesson.version || pin.digest !== lesson.digest) ? 'a newer version replaced the pinned one' : null;
        if (problem || changed) {
          throw ApplicationFailure.nonRetryable(
            `Prepared lesson ${pin.id}@${pin.version} is no longer eligible for disclosure before the ${stage.replace('_', ' ')} call (${problem ?? changed}). Start a fresh run to rebuild context.`,
            'LessonPinUnavailable',
          );
        }
      }
    }
    params.onChecked?.({ stage, at, pins: pins.length });
  };
}
