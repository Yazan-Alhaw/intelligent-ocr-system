import { randomUUID } from 'node:crypto';
import {
  BadInputError,
  SyncReceiptSchema,
  type ExtractedDocument,
  type HealthStatus,
  type IntegrationAdapter,
  type SandboxErpStore,
  type SyncContext,
  type SyncReceipt,
} from '@ocr-mvp/core';
import { mapErpPayload } from '../mappers/payload-mappers.js';
import { assertSupportedEntity } from './validation.js';

/**
 * Built-in sandbox ERP adapter backed by `SandboxErpStore.upsertSandboxErpRecord`.
 */
export class MockERPAdapter implements IntegrationAdapter {
  readonly id = 'mock-erp';
  readonly name = 'Sandbox Mock ERP';
  readonly category = 'erp' as const;
  readonly supportedEntities = ['invoice', 'expense', 'purchase_order', 'contact'] as const;

  constructor(private readonly defaultSandboxStore?: SandboxErpStore) {}

  async healthCheck(): Promise<HealthStatus> {
    return {
      ok: true,
      details: 'Built-in SQLite ERP sandbox ready',
    };
  }

  async previewPayload(
    doc: ExtractedDocument,
    targetEntity: string,
  ): Promise<Record<string, unknown>> {
    assertSupportedEntity('MockERPAdapter', this.supportedEntities, targetEntity);
    return mapErpPayload(doc, targetEntity);
  }

  async pushRecord(
    doc: ExtractedDocument,
    targetEntity: string,
    ctx: SyncContext,
  ): Promise<SyncReceipt> {
    assertSupportedEntity('MockERPAdapter', this.supportedEntities, targetEntity);

    const store = this.defaultSandboxStore ?? ctx.sandboxStore;
    if (!store) {
      throw new BadInputError(
        'MockERPAdapter requires a SandboxErpStore via constructor or ctx.sandboxStore',
      );
    }

    const payload = await this.previewPayload(doc, targetEntity);
    const now = new Date().toISOString();
    const externalId = `erp_${targetEntity}_${randomUUID().slice(0, 8)}`;

    const saved = await store.upsertSandboxErpRecord({
      id: randomUUID(),
      idempotencyKey: ctx.idempotencyKey,
      documentId: ctx.documentId,
      entityType: targetEntity,
      externalId,
      payload,
      createdAt: now,
      updatedAt: now,
    });

    return SyncReceiptSchema.parse({
      integrationId: this.id,
      targetEntity,
      externalId: saved.externalId,
      idempotencyKey: ctx.idempotencyKey,
      status: 'synced',
      syncedAt: saved.updatedAt,
      responsePayload: {
        recordId: saved.id,
        entityType: saved.entityType,
        payload: saved.payload,
      },
    });
  }
}
