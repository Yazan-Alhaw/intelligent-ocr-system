import { createHmac } from 'node:crypto';
import {
  SyncReceiptSchema,
  type ExtractedDocument,
  type HealthStatus,
  type IntegrationAdapter,
  type SyncContext,
  type SyncReceipt,
} from '@ocr-mvp/core';
import { flattenFields } from '../mappers/payload-mappers.js';
import { assertSupportedEntity } from './validation.js';

/**
 * Generic HTTP webhook adapter with optional HMAC-SHA256 signing and idempotency headers.
 */
export class WebhookAdapter implements IntegrationAdapter {
  readonly id = 'webhook';
  readonly name = 'Generic HTTP Webhook';
  readonly category = 'webhook' as const;
  readonly supportedEntities = [
    'invoice',
    'expense',
    'purchase_order',
    'contact',
    'company',
    'deal',
    'document',
    'generic',
  ] as const;

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async healthCheck(config?: Record<string, unknown>): Promise<HealthStatus> {
    const url = typeof config?.url === 'string' ? config.url.trim() : '';
    if (!url) {
      return {
        ok: false,
        details: 'Webhook URL is not configured',
      };
    }
    return {
      ok: true,
      details: `Webhook URL configured (${url})`,
    };
  }

  async previewPayload(
    doc: ExtractedDocument,
    targetEntity: string,
  ): Promise<Record<string, unknown>> {
    assertSupportedEntity('WebhookAdapter', this.supportedEntities, targetEntity);
    return {
      event: 'ocr.document.synced',
      entity: targetEntity,
      documentType: doc.documentType,
      fields: flattenFields(doc),
      lineItems: doc.lineItems.map((item) => ({ ...item })),
      overallConfidence: doc.overallConfidence,
    };
  }

  async pushRecord(
    doc: ExtractedDocument,
    targetEntity: string,
    ctx: SyncContext,
  ): Promise<SyncReceipt> {
    assertSupportedEntity('WebhookAdapter', this.supportedEntities, targetEntity);
    const url = typeof ctx.config?.url === 'string' ? ctx.config.url.trim() : '';
    const secret = typeof ctx.config?.secret === 'string' ? ctx.config.secret : '';
    const customHeaders =
      ctx.config?.headers && typeof ctx.config.headers === 'object'
        ? (ctx.config.headers as Record<string, unknown>)
        : undefined;

    const syncedAt = new Date().toISOString();

    if (!url) {
      return SyncReceiptSchema.parse({
        integrationId: this.id,
        targetEntity,
        externalId: '',
        idempotencyKey: ctx.idempotencyKey,
        status: 'failed',
        syncedAt,
        errorMessage: 'Webhook URL is not configured',
      });
    }

    const payload = await this.previewPayload(doc, targetEntity);
    const body = JSON.stringify(payload);

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Idempotency-Key': ctx.idempotencyKey,
    };

    if (customHeaders) {
      for (const [key, value] of Object.entries(customHeaders)) {
        if (typeof value === 'string') {
          headers[key] = value;
        }
      }
    }

    if (secret) {
      const signature = createHmac('sha256', secret).update(body).digest('hex');
      headers['X-OCR-Signature'] = `sha256=${signature}`;
    }

    try {
      const response = await this.fetchImpl(url, {
        method: 'POST',
        headers,
        body,
      });

      const rawText = await response.text();
      let parsedBody: unknown = rawText;
      if (rawText) {
        try {
          parsedBody = JSON.parse(rawText);
        } catch {
          parsedBody = rawText;
        }
      }

      if (!response.ok) {
        return SyncReceiptSchema.parse({
          integrationId: this.id,
          targetEntity,
          externalId: '',
          idempotencyKey: ctx.idempotencyKey,
          status: 'failed',
          syncedAt,
          errorMessage: `Webhook returned HTTP ${response.status}`,
          responsePayload: {
            statusCode: response.status,
            body: parsedBody,
          },
        });
      }

      const externalId =
        parsedBody &&
        typeof parsedBody === 'object' &&
        'id' in parsedBody &&
        typeof (parsedBody as { id: unknown }).id === 'string'
          ? (parsedBody as { id: string }).id
          : ctx.idempotencyKey;

      return SyncReceiptSchema.parse({
        integrationId: this.id,
        targetEntity,
        externalId,
        idempotencyKey: ctx.idempotencyKey,
        status: 'synced',
        syncedAt,
        responsePayload: {
          statusCode: response.status,
          body: parsedBody,
        },
      });
    } catch (err) {
      return SyncReceiptSchema.parse({
        integrationId: this.id,
        targetEntity,
        externalId: '',
        idempotencyKey: ctx.idempotencyKey,
        status: 'failed',
        syncedAt,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
