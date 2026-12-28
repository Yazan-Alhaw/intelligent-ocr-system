import { z } from 'zod';
import type { HealthStatus } from './common.js';
import type { ExtractedDocument } from './ai.js';
import type { SandboxErpStore } from '../storage/repository.js';

export const IntegrationCategorySchema = z.enum(['crm', 'erp', 'webhook']);
export type IntegrationCategory = z.infer<typeof IntegrationCategorySchema>;

export const SyncReceiptSchema = z.object({
  integrationId: z.string(),
  targetEntity: z.string(),
  externalId: z.string(),
  idempotencyKey: z.string(),
  status: z.enum(['synced', 'dry_run', 'failed']),
  syncedAt: z.string(),
  responsePayload: z.record(z.unknown()).optional(),
  errorMessage: z.string().optional(),
});
export type SyncReceipt = z.infer<typeof SyncReceiptSchema>;

export const SandboxErpRecordSchema = z.object({
  id: z.string(),
  idempotencyKey: z.string(),
  documentId: z.string(),
  entityType: z.string(),
  externalId: z.string(),
  payload: z.record(z.unknown()),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type SandboxErpRecord = z.infer<typeof SandboxErpRecordSchema>;

export interface SyncContext {
  documentId: string;
  idempotencyKey: string;
  config?: Record<string, unknown>;
  sandboxStore?: SandboxErpStore;
}

export interface IntegrationAdapter {
  readonly id: string;
  readonly name: string;
  readonly category: IntegrationCategory;
  readonly supportedEntities: readonly string[];
  healthCheck(config?: Record<string, unknown>): Promise<HealthStatus>;
  previewPayload(doc: ExtractedDocument, targetEntity: string): Promise<Record<string, unknown>>;
  pushRecord(
    doc: ExtractedDocument,
    targetEntity: string,
    ctx: SyncContext,
  ): Promise<SyncReceipt>;
}
