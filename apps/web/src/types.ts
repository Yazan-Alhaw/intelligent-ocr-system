// Re-export shared domain/contract types from @ocr-mvp/core/types (browser-safe, type-only)
export type {
  ActorType,
  AiMode,
  AllPluginsHealth,
  AppSettings,
  AuditEvent,
  BoundingBox,
  DocumentJob,
  DocumentStatus,
  DocumentType,
  DryRunSyncResult,
  ExtractedBy,
  ExtractedDocument,
  ExtractedField,
  HealthStatus,
  IntegrationCategory,
  JobRunnerStats,
  LineItem,
  LiveSyncResult,
  OCRBlock,
  OCRCapability,
  OCRPage,
  OCRResult,
  PluginHealthEntry,
  PushToIntegrationResult as SyncResult,
  ReviewDocumentInput,
  SandboxErpRecord,
  SyncReceipt,
  SystemStatus,
} from '@ocr-mvp/core/types';

import type {
  AiMode,
  AllPluginsHealth,
  AppSettings,
  AuditEvent,
  DocumentJob,
  IntegrationCategory,
  OCRCapability,
  SystemStatus,
} from '@ocr-mvp/core/types';

export interface DocumentOcrInspection {
  category: string;
  needsVisualOcr: boolean;
  hasTextLayer?: boolean;
  hasEmbeddedImages?: boolean;
  recommendedStrategy?: string;
  reason?: string;
}

export interface DocumentDetailResponse {
  document: DocumentJob;
  auditEvents: AuditEvent[];
  ocrInspection?: DocumentOcrInspection | null;
}

export type AppSettingsPatch = {
  aiMode?: AiMode;
  defaultOcrProviderId?: string;
  defaultAiProviderId?: string;
  defaultIntegrationId?: string;
  autoApproveThreshold?: number;
  requireReview?: boolean;
  aiApi?: Partial<AppSettings['aiApi']>;
  webhook?: Partial<AppSettings['webhook']>;
  hubspot?: Partial<AppSettings['hubspot']>;
};

export interface HealthResponse {
  ok: boolean;
  status: SystemStatus;
}

export interface OCRPluginInfo {
  id: string;
  name: string;
  version: string;
  supportedMimeTypes: string[];
  capabilities: OCRCapability[];
}

export interface AIPluginInfo {
  id: string;
  name: string;
  mode: 'api' | 'local-heuristic';
}

export interface IntegrationPluginInfo {
  id: string;
  name: string;
  category: IntegrationCategory;
  supportedEntities: string[];
}

export interface McpHarnessOcrInfo {
  enabled?: boolean;
  providerId?: string;
  description?: string;
  [key: string]: unknown;
}

export interface PluginsResponse {
  ocr: OCRPluginInfo[];
  ai: AIPluginInfo[];
  integrations: IntegrationPluginInfo[];
  health: AllPluginsHealth;
  mcpHarnessOcr?: McpHarnessOcrInfo;
}

export interface SampleInfo {
  name: string;
  filename: string;
  mimeType: string;
  size: number;
}

export interface McpConfig {
  mcpServers: {
    [name: string]: {
      command: string;
      args: string[];
      env?: Record<string, string>;
    };
  };
}

export interface SettingsResponse {
  settings: AppSettings;
  mcpConfig: McpConfig;
}

export type ActiveView = 'queue' | 'workbench' | 'integrations' | 'settings';
