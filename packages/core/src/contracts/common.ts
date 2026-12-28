import { z } from 'zod';

export const DocumentStatusSchema = z.enum([
  'uploaded',
  'ocr_queued',
  'ocr_processing',
  'ocr_completed',
  'ai_structuring',
  'pending_review',
  'approved',
  'rejected',
  'syncing',
  'synced',
  'failed',
]);
export type DocumentStatus = z.infer<typeof DocumentStatusSchema>;

export const HealthStatusSchema = z.object({
  ok: z.boolean(),
  details: z.string().optional(),
  latencyMs: z.number().nonnegative().optional(),
});
export type HealthStatus = z.infer<typeof HealthStatusSchema>;

export const ActorTypeSchema = z.enum(['user', 'mcp_harness', 'ai_api', 'system']);
export type ActorType = z.infer<typeof ActorTypeSchema>;

export const ActorSchema = z.object({
  type: ActorTypeSchema,
  id: z.string().min(1),
});
export type Actor = z.infer<typeof ActorSchema>;

export const AuditEventSchema = z.object({
  id: z.string(),
  documentId: z.string(),
  actorType: ActorTypeSchema,
  actorId: z.string(),
  action: z.string(),
  payload: z.record(z.unknown()).optional(),
  createdAt: z.string(),
});
export type AuditEvent = z.infer<typeof AuditEventSchema>;

export const AiModeSchema = z.enum(['mcp_harness', 'api', 'heuristic']);
export type AiMode = z.infer<typeof AiModeSchema>;

export const AppSettingsSchema = z.object({
  aiMode: AiModeSchema.default('mcp_harness'),
  defaultOcrProviderId: z.string().default('auto'),
  defaultAiProviderId: z.string().default('heuristic'),
  defaultIntegrationId: z.string().default('mock-erp'),
  autoApproveThreshold: z.number().min(0).max(1).default(0.85),
  requireReview: z.boolean().default(true),
  aiApi: z
    .object({
      baseUrl: z.string().default('https://api.openai.com/v1'),
      apiKey: z.string().default(''),
      model: z.string().default('gpt-4o-mini'),
    })
    .default({}),
  webhook: z
    .object({
      url: z.string().default(''),
      secret: z.string().default(''),
      headers: z.record(z.string()).default({}),
    })
    .default({}),
  hubspot: z
    .object({
      apiKey: z.string().default(''),
      dryRun: z.boolean().default(true),
    })
    .default({}),
  pluginConfigs: z.record(z.string(), z.record(z.unknown())).default({}),
});
export type AppSettings = z.infer<typeof AppSettingsSchema>;

export const DEFAULT_APP_SETTINGS: AppSettings = AppSettingsSchema.parse({});

export const SENSITIVE_KEY_PATTERN = /apiKey|secret|token|password/i;

function maskSecret(secret: string): string {
  if (!secret) return '';
  if (secret.length <= 4) return '****';
  return `****${secret.slice(-4)}`;
}

export function isMaskedSecret(value: string | undefined): boolean {
  if (!value) return false;
  return /^\*{4,}/.test(value);
}

function maskRecordSecrets(record: Record<string, unknown>): Record<string, unknown> {
  const masked: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (SENSITIVE_KEY_PATTERN.test(key) && typeof value === 'string') {
      masked[key] = maskSecret(value);
    } else if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      masked[key] = maskRecordSecrets(value as Record<string, unknown>);
    } else {
      masked[key] = value;
    }
  }
  return masked;
}

export function maskSensitiveSettings(settings: AppSettings): AppSettings {
  const maskedPluginConfigs: Record<string, Record<string, unknown>> = {};
  for (const [pluginId, cfg] of Object.entries(settings.pluginConfigs ?? {})) {
    maskedPluginConfigs[pluginId] = maskRecordSecrets(cfg);
  }

  return {
    ...settings,
    aiApi: {
      ...settings.aiApi,
      apiKey: maskSecret(settings.aiApi.apiKey),
    },
    webhook: {
      ...settings.webhook,
      secret: maskSecret(settings.webhook.secret),
      headers: { ...settings.webhook.headers },
    },
    hubspot: {
      ...settings.hubspot,
      apiKey: maskSecret(settings.hubspot.apiKey),
    },
    pluginConfigs: maskedPluginConfigs,
  };
}
