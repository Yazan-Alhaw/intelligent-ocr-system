import {
  SyncReceiptSchema,
  type ExtractedDocument,
  type HealthStatus,
  type IntegrationAdapter,
  type SyncContext,
  type SyncReceipt,
} from '@ocr-mvp/core';
import { mapHubSpotPayload } from '../mappers/payload-mappers.js';
import { assertSupportedEntity } from './validation.js';

const HUBSPOT_ENDPOINTS: Record<string, string> = {
  contact: 'contacts',
  company: 'companies',
  deal: 'deals',
};

/**
 * HubSpot CRM v3 adapter supporting contacts, companies, and deals with safe dry-run default.
 */
export class HubSpotAdapter implements IntegrationAdapter {
  readonly id = 'hubspot';
  readonly name = 'HubSpot CRM (v3)';
  readonly category = 'crm' as const;
  readonly supportedEntities = ['contact', 'company', 'deal'] as const;

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async healthCheck(config?: Record<string, unknown>): Promise<HealthStatus> {
    const apiKey = typeof config?.apiKey === 'string' ? config.apiKey.trim() : '';
    if (!apiKey) {
      return {
        ok: true,
        details: 'Dry-run mode (no HubSpot API key configured)',
      };
    }
    if (config?.dryRun !== false) {
      return {
        ok: true,
        details: 'Dry-run mode enabled (API key configured)',
      };
    }
    return {
      ok: true,
      details: 'Live mode configured (HubSpot CRM v3)',
    };
  }

  async previewPayload(
    doc: ExtractedDocument,
    targetEntity: string,
  ): Promise<Record<string, unknown>> {
    assertSupportedEntity('HubSpotAdapter', this.supportedEntities, targetEntity);
    return mapHubSpotPayload(doc, targetEntity);
  }

  async pushRecord(
    doc: ExtractedDocument,
    targetEntity: string,
    ctx: SyncContext,
  ): Promise<SyncReceipt> {
    assertSupportedEntity('HubSpotAdapter', this.supportedEntities, targetEntity);
    const endpoint = HUBSPOT_ENDPOINTS[targetEntity];

    const payload = await this.previewPayload(doc, targetEntity);
    const apiKey = typeof ctx.config?.apiKey === 'string' ? ctx.config.apiKey.trim() : '';
    const isDryRun = ctx.config?.dryRun !== false || !apiKey;
    const syncedAt = new Date().toISOString();

    if (isDryRun) {
      return SyncReceiptSchema.parse({
        integrationId: this.id,
        targetEntity,
        externalId: `dry_run_${ctx.idempotencyKey.slice(0, 12)}`,
        idempotencyKey: ctx.idempotencyKey,
        status: 'dry_run',
        syncedAt,
        responsePayload: {
          dryRun: true,
          endpoint: `/crm/v3/objects/${endpoint}`,
          payload,
        },
      });
    }

    try {
      const response = await this.fetchImpl(
        `https://api.hubapi.com/crm/v3/objects/${endpoint}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        },
      );

      const rawText = await response.text();
      let parsedBody: Record<string, unknown> | undefined;
      if (rawText) {
        try {
          parsedBody = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsedBody = { raw: rawText };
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
          errorMessage: `HubSpot API returned HTTP ${response.status}`,
          responsePayload: parsedBody,
        });
      }

      const externalId =
        parsedBody && typeof parsedBody.id === 'string'
          ? parsedBody.id
          : ctx.idempotencyKey;

      return SyncReceiptSchema.parse({
        integrationId: this.id,
        targetEntity,
        externalId,
        idempotencyKey: ctx.idempotencyKey,
        status: 'synced',
        syncedAt,
        responsePayload: parsedBody,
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
