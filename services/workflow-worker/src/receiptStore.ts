import type { ImpactPrediction, ImpactPredictionReceipt, ImpactPredictionReceiptStore } from '@aeos/execution';
import type { CoreApiClient, ImpactPredictionRecord } from './coreApi.ts';

/**
 * Impact-prediction receipts from the control plane: core-api validates the
 * sealed prediction, binds it to the agent run and stamps the authoritative
 * `received_at` before the runner allows the first mutation (ADR-0012).
 */
export class CoreApiReceiptStore implements ImpactPredictionReceiptStore {
  private readonly coreApi: CoreApiClient;
  private readonly runId: string;

  constructor(coreApi: CoreApiClient, runId: string) {
    this.coreApi = coreApi;
    this.runId = runId;
  }

  private static toReceipt(record: ImpactPredictionRecord): ImpactPredictionReceipt {
    return {
      predictionId: record.prediction_id,
      digest: record.digest,
      recordedAt: record.recorded_at.replace(/\.\d+Z$/, 'Z'),
      receivedAt: record.received_at.replace(/\.\d+Z$/, 'Z'),
      prediction: record.payload as ImpactPrediction,
    };
  }

  async record(prediction: ImpactPrediction): Promise<ImpactPredictionReceipt> {
    return CoreApiReceiptStore.toReceipt(await this.coreApi.recordImpactPrediction(this.runId, prediction));
  }

  async get(predictionId: string): Promise<ImpactPredictionReceipt | null> {
    const found = (await this.coreApi.listImpactPredictions(this.runId)).find((p) => p.prediction_id === predictionId);
    return found ? CoreApiReceiptStore.toReceipt(found) : null;
  }

  async listByExecution(executionId: string): Promise<ImpactPredictionReceipt[]> {
    if (executionId !== this.runId) return [];
    return (await this.coreApi.listImpactPredictions(this.runId)).map((p) => CoreApiReceiptStore.toReceipt(p));
  }
}
