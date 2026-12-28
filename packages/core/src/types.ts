// Browser-safe type-only entry point (no runtime or node:* imports).
export type {
  Actor,
  ActorType,
  AiMode,
  AppSettings,
  AuditEvent,
  DocumentStatus,
  HealthStatus,
} from './contracts/common.js';

export type {
  BoundingBox,
  OCRApiConfig,
  OCRBlock,
  OCRCapability,
  OCRDocumentInput,
  OCROptions,
  OCRPage,
  OCRProvider,
  OCRResult,
  SubmitOcrResultInput,
} from './contracts/ocr.js';

export type {
  AIProvider,
  AIProviderConfig,
  DocumentType,
  ExtractedBy,
  ExtractedDocument,
  ExtractedField,
  LineItem,
  StructureInput,
} from './contracts/ai.js';

export type {
  IntegrationAdapter,
  IntegrationCategory,
  SandboxErpRecord,
  SyncContext,
  SyncReceipt,
} from './contracts/integration.js';

export type {
  DocumentJob,
  DocumentJobPatch,
  IngestDocumentInput,
  ReviewDocumentInput,
} from './contracts/document.js';

export type {
  AllPluginsHealth,
  PluginHealthEntry,
} from './registry/plugin-registry.js';

export type {
  AuditStore,
  DocumentStore,
  JobRepository,
  ListDocumentsFilter,
  SandboxErpStore,
  SettingsStore,
} from './storage/repository.js';

export type { FileStorage } from './storage/file-store.js';

export type {
  BackgroundJobRunnerOptions,
  JobRunnerStats,
} from './queue/background-job-runner.js';

export type {
  DryRunSyncResult,
  LiveSyncResult,
  OcrTaskExecutor,
  PushToIntegrationResult,
  SystemStatus,
  WorkflowEngineOptions,
} from './engine/workflow-engine.js';

export type { OcrCatalogEntry } from './security/file-security.js';
