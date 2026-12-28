import crypto from 'node:crypto';
import path from 'node:path';
import type { z } from 'zod';
import {
  Actor,
  AiMode,
  AppSettings,
  AuditEvent,
  DocumentStatus,
  maskSensitiveSettings,
} from '../contracts/common.js';
import {
  OCRCapability,
  OCROptions,
  OCRProvider,
  OCRResult,
  OCRResultSchema,
  SubmitOcrResultInput,
  SubmitOcrResultInputSchema,
} from '../contracts/ocr.js';
import {
  DocumentType,
  ExtractedDocument,
  ExtractedDocumentSchema,
} from '../contracts/ai.js';
import {
  DocumentJob,
  IngestDocumentInput,
  ReviewDocumentInput,
  ReviewDocumentInputSchema,
} from '../contracts/document.js';
import {
  SandboxErpRecord,
  SyncReceipt,
  SyncReceiptSchema,
} from '../contracts/integration.js';
import { BadInputError, ConflictError, NotFoundError } from '../errors.js';
import { AllPluginsHealth, PluginRegistry } from '../registry/plugin-registry.js';
import type {
  JobRepository,
  ListDocumentsFilter,
  SandboxErpStore,
} from '../storage/repository.js';
import { FileStorage, LocalFileStorage } from '../storage/file-store.js';
import { BackgroundJobRunner, JobRunnerStats } from '../queue/background-job-runner.js';
import { SettingsService } from './settings-service.js';

export type OcrTaskExecutor = (
  job: DocumentJob,
  provider: OCRProvider,
  options?: OCROptions,
) => Promise<OCRResult>;

export interface WorkflowEngineOptions {
  repo: JobRepository;
  registry: PluginRegistry;
  jobRunner?: BackgroundJobRunner;
  ocrExecutor?: OcrTaskExecutor;
  uploadsDir?: string;
  fileStorage?: FileStorage;
  sandboxStore?: SandboxErpStore;
  settingsService?: SettingsService;
}

export interface DryRunSyncResult {
  dryRun: true;
  integrationId: string;
  targetEntity: string;
  payload: Record<string, unknown>;
}

export interface LiveSyncResult {
  dryRun: false;
  job: DocumentJob;
  receipt: SyncReceipt;
}

export type PushToIntegrationResult = DryRunSyncResult | LiveSyncResult;

export interface SystemStatus {
  plugins: AllPluginsHealth;
  queue: JobRunnerStats;
  settings: AppSettings;
}

const DEFAULT_ACTOR: Actor = { type: 'system', id: 'workflow-engine' };

export class WorkflowEngine {
  private readonly repo: JobRepository;
  private readonly registry: PluginRegistry;
  private readonly jobRunner: BackgroundJobRunner;
  private readonly ocrExecutor: OcrTaskExecutor;
  private readonly uploadsDir: string;
  private readonly fileStorage: FileStorage;
  private readonly sandboxStore: SandboxErpStore;
  private readonly settingsService: SettingsService;
  private readonly activeJobPromises = new Map<string, Promise<DocumentJob>>();

  constructor(opts: WorkflowEngineOptions) {
    this.repo = opts.repo;
    this.registry = opts.registry;
    this.jobRunner = opts.jobRunner ?? new BackgroundJobRunner({ concurrency: 2 });
    this.uploadsDir = opts.uploadsDir ?? path.resolve(process.cwd(), 'data', 'uploads');
    this.fileStorage = opts.fileStorage ?? new LocalFileStorage(this.uploadsDir);
    this.sandboxStore = opts.sandboxStore ?? opts.repo;
    this.settingsService = opts.settingsService ?? new SettingsService(opts.repo);
    this.ocrExecutor =
      opts.ocrExecutor ??
      (async (job, provider, options) => {
        const buffer = await this.fileStorage.read(job.filePath);
        return provider.extract(
          {
            documentId: job.id,
            filename: job.filename,
            mimeType: job.mimeType,
            filePath: job.filePath,
            buffer: buffer as Uint8Array<ArrayBuffer>,
          },
          options,
        );
      });
  }

  private async logAudit(
    documentId: string,
    action: string,
    actor: Actor = DEFAULT_ACTOR,
    payload?: Record<string, unknown>,
  ): Promise<AuditEvent> {
    const event: AuditEvent = {
      id: crypto.randomUUID(),
      documentId,
      actorType: actor.type,
      actorId: actor.id,
      action,
      payload,
      createdAt: new Date().toISOString(),
    };
    return this.repo.appendAuditEvent(event);
  }

  async ingestDocument(input: IngestDocumentInput): Promise<DocumentJob> {
    if (!input.buffer && !input.sourceFilePath) {
      throw new BadInputError('ingestDocument requires either buffer or sourceFilePath');
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const actor = input.actor ?? DEFAULT_ACTOR;

    let filePath: string;
    let fileBuffer: Buffer;

    if (input.buffer) {
      filePath = await this.fileStorage.save(id, input.filename, input.buffer);
      fileBuffer = input.buffer;
    } else {
      filePath = path.resolve(input.sourceFilePath!);
      fileBuffer = await this.fileStorage.read(filePath);
    }

    const sha256 = crypto.createHash('sha256').update(fileBuffer).digest('hex');
    const fileSize = fileBuffer.byteLength;

    const job: DocumentJob = {
      id,
      filename: input.filename,
      mimeType: input.mimeType,
      filePath,
      fileSize,
      sha256,
      status: 'uploaded',
      ocrProviderId: null,
      ocrResult: null,
      aiMode: null,
      aiProviderId: null,
      extractedDoc: null,
      overallConfidence: null,
      targetIntegrationId: null,
      targetEntity: null,
      syncReceipt: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
    };

    const created = await this.repo.createDocument(job);
    await this.logAudit(created.id, 'document_ingested', actor, {
      filename: created.filename,
      mimeType: created.mimeType,
      fileSize: created.fileSize,
      sha256: created.sha256,
    });

    if (input.autoOcr) {
      return this.enqueueOcr(created.id, {
        providerId: input.ocrProviderId,
        preferCapability: input.preferCapability,
        actor,
      });
    }

    return created;
  }

  async enqueueOcr(
    jobId: string,
    opts?: {
      providerId?: string;
      preferCapability?: OCRCapability;
      options?: OCROptions;
      actor?: Actor;
    },
  ): Promise<DocumentJob> {
    const job = await this.repo.getDocument(jobId);
    if (!job) {
      throw new NotFoundError(`Document "${jobId}" not found`);
    }

    const settings = await this.settingsService.getSettings();
    const requestedProviderId =
      opts?.providerId ??
      (settings.defaultOcrProviderId !== 'auto' ? settings.defaultOcrProviderId : undefined);
    const provider = this.registry.resolveOCR(job.mimeType, {
      providerId: requestedProviderId,
      preferCapability: opts?.preferCapability,
    });

    const actor = opts?.actor ?? DEFAULT_ACTOR;

    const queuedJob = await this.repo.updateDocument(jobId, {
      status: 'ocr_queued',
      ocrProviderId: provider.id,
      errorMessage: null,
    });

    await this.logAudit(jobId, 'ocr_queued', actor, {
      providerId: provider.id,
      preferCapability: opts?.preferCapability,
    });

    const promise = this.jobRunner
      .enqueue(`ocr:${jobId}`, async (): Promise<DocumentJob> => {
        const processingJob = await this.repo.updateDocument(jobId, {
          status: 'ocr_processing',
          ocrProviderId: provider.id,
          errorMessage: null,
        });
        await this.logAudit(jobId, 'ocr_started', { type: 'system', id: provider.id }, {
          providerId: provider.id,
        });

        try {
          const apiConfig = {
            baseUrl: settings.aiApi.baseUrl,
            apiKey: settings.aiApi.apiKey,
            model: settings.aiApi.model,
          };
          const rawResult = await this.ocrExecutor(processingJob, provider, {
            ...opts?.options,
            preferCapability: opts?.preferCapability ?? opts?.options?.preferCapability,
            apiConfig: opts?.options?.apiConfig ?? apiConfig,
            extra: {
              apiConfig,
              ...(opts?.options?.extra ?? {}),
            },
          });
          const ocrResult = OCRResultSchema.parse(rawResult);

          const completed = await this.repo.updateDocument(jobId, {
            status: 'ocr_completed',
            ocrProviderId: provider.id,
            ocrResult,
            errorMessage: null,
          });

          await this.logAudit(jobId, 'ocr_completed', { type: 'system', id: provider.id }, {
            providerId: provider.id,
            averageConfidence: ocrResult.averageConfidence,
            durationMs: ocrResult.durationMs,
            pages: ocrResult.pages.length,
          });

          return completed;
        } catch (err) {
          const errorMessage = err instanceof Error ? err.message : String(err);
          const failed = await this.repo.updateDocument(jobId, {
            status: 'failed',
            errorMessage,
          });
          await this.logAudit(jobId, 'ocr_failed', { type: 'system', id: provider.id }, {
            providerId: provider.id,
            errorMessage,
          });
          return failed;
        }
      })
      .finally(() => {
        this.activeJobPromises.delete(jobId);
      });

    this.activeJobPromises.set(jobId, promise);
    return queuedJob;
  }

  async waitForJob(jobId: string): Promise<DocumentJob | null> {
    const active = this.activeJobPromises.get(jobId);
    if (active) {
      await active;
    }
    return this.repo.getDocument(jobId);
  }

  async submitOcrResult(
    jobId: string,
    input: SubmitOcrResultInput | z.input<typeof SubmitOcrResultInputSchema>,
    opts?: { actor?: Actor },
  ): Promise<DocumentJob> {
    const job = await this.repo.getDocument(jobId);
    if (!job) {
      throw new NotFoundError(`Document "${jobId}" not found`);
    }

    const validated = SubmitOcrResultInputSchema.parse(input);
    const rawText = validated.rawText ?? validated.markdown;
    const pages =
      validated.pages && validated.pages.length > 0
        ? validated.pages
        : [
            {
              pageNumber: 1,
              text: rawText,
              blocks: [],
              confidence: validated.averageConfidence,
            },
          ];

    const ocrResult = OCRResultSchema.parse({
      providerId: validated.providerId,
      rawText,
      markdown: validated.markdown,
      pages,
      averageConfidence: validated.averageConfidence,
      durationMs: validated.durationMs,
      metadata: {
        submittedByHarness: true,
        ...(validated.metadata ?? {}),
      },
    });

    const updated = await this.repo.updateDocument(jobId, {
      status: 'ocr_completed',
      ocrProviderId: ocrResult.providerId,
      ocrResult,
      errorMessage: null,
    });

    await this.logAudit(
      jobId,
      'ocr_completed',
      opts?.actor ?? { type: 'mcp_harness', id: ocrResult.providerId },
      {
        providerId: ocrResult.providerId,
        submittedByHarness: true,
        averageConfidence: ocrResult.averageConfidence,
        pages: ocrResult.pages.length,
      },
    );

    return updated;
  }

  async submitStructuredData(
    jobId: string,
    structuredData: unknown,
    opts?: {
      actor?: Actor;
      aiMode?: AiMode;
      aiProviderId?: string;
      autoApprove?: boolean;
      reviewDecision?: 'approve' | 'reject';
    },
  ): Promise<DocumentJob> {
    const job = await this.repo.getDocument(jobId);
    if (!job) {
      throw new NotFoundError(`Document "${jobId}" not found`);
    }

    const extractedDoc: ExtractedDocument = ExtractedDocumentSchema.parse(structuredData);
    const settings = await this.settingsService.getSettings();
    const actor = opts?.actor ?? DEFAULT_ACTOR;

    let nextStatus: DocumentStatus;
    if (opts?.reviewDecision === 'reject') {
      nextStatus = 'rejected';
    } else if (
      opts?.reviewDecision === 'approve' ||
      opts?.autoApprove === true ||
      (!settings.requireReview &&
        extractedDoc.overallConfidence >= settings.autoApproveThreshold)
    ) {
      nextStatus = 'approved';
    } else {
      nextStatus = 'pending_review';
    }

    const aiMode: AiMode =
      opts?.aiMode ??
      (extractedDoc.extractedBy.mode === 'local-heuristic'
        ? 'heuristic'
        : extractedDoc.extractedBy.mode);

    const updated = await this.repo.updateDocument(jobId, {
      status: nextStatus,
      aiMode,
      aiProviderId: opts?.aiProviderId ?? extractedDoc.extractedBy.actor,
      extractedDoc,
      overallConfidence: extractedDoc.overallConfidence,
      errorMessage: null,
    });

    await this.logAudit(jobId, 'structured_data_submitted', actor, {
      documentType: extractedDoc.documentType,
      overallConfidence: extractedDoc.overallConfidence,
      aiMode,
      status: nextStatus,
      reviewDecision: opts?.reviewDecision,
    });

    return updated;
  }

  async extractWithAI(
    jobId: string,
    opts?: {
      providerId?: string;
      documentTypeHint?: DocumentType;
      actor?: Actor;
      autoApprove?: boolean;
      reviewDecision?: 'approve' | 'reject';
    },
  ): Promise<DocumentJob> {
    const job = await this.repo.getDocument(jobId);
    if (!job) {
      throw new NotFoundError(`Document "${jobId}" not found`);
    }
    if (!job.ocrResult) {
      throw new ConflictError(`Document "${jobId}" has no OCR result yet. Run OCR first.`);
    }

    const settings = await this.settingsService.getSettings();
    let providerId: string;
    if (opts?.providerId) {
      providerId = opts.providerId;
    } else if (settings.aiMode === 'api') {
      providerId =
        settings.defaultAiProviderId && settings.defaultAiProviderId !== 'heuristic'
          ? settings.defaultAiProviderId
          : 'openai-compatible';
    } else if (settings.aiMode === 'heuristic') {
      providerId = 'heuristic';
    } else {
      providerId = settings.defaultAiProviderId || 'heuristic';
    }

    const provider = this.registry.getAI(providerId);

    if (!provider) {
      const available = this.registry
        .listAI()
        .map((p) => p.id)
        .join(', ');
      throw new BadInputError(
        `AI provider "${providerId}" not found. Available: [${available}]`,
      );
    }

    const actor = opts?.actor ?? {
      type: provider.mode === 'api' ? 'ai_api' : 'system',
      id: provider.id,
    };

    await this.repo.updateDocument(jobId, {
      status: 'ai_structuring',
      aiProviderId: provider.id,
      errorMessage: null,
    });
    await this.logAudit(jobId, 'ai_structuring_started', actor, {
      providerId: provider.id,
      documentTypeHint: opts?.documentTypeHint,
    });

    try {
      const extracted = await provider.structureDocument(
        {
          ocrResult: job.ocrResult,
          documentTypeHint: opts?.documentTypeHint,
          filename: job.filename,
        },
        {
          baseUrl: settings.aiApi.baseUrl,
          apiKey: settings.aiApi.apiKey,
          model: settings.aiApi.model,
        },
      );

      return await this.submitStructuredData(jobId, extracted, {
        actor,
        aiMode: provider.mode === 'api' ? 'api' : 'heuristic',
        aiProviderId: provider.id,
        autoApprove: opts?.autoApprove,
        reviewDecision: opts?.reviewDecision,
      });
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      await this.repo.updateDocument(jobId, {
        status: 'failed',
        errorMessage,
      });
      await this.logAudit(jobId, 'ai_structuring_failed', actor, {
        providerId: provider.id,
        errorMessage,
      });
      throw err;
    }
  }

  async reviewDocument(
    jobId: string,
    input: ReviewDocumentInput,
    actor: Actor = { type: 'user', id: 'reviewer' },
  ): Promise<DocumentJob> {
    const validated = ReviewDocumentInputSchema.parse(input);
    const job = await this.repo.getDocument(jobId);
    if (!job) {
      throw new NotFoundError(`Document "${jobId}" not found`);
    }

    let updatedExtracted = job.extractedDoc;
    if (validated.action === 'approve' && !updatedExtracted) {
      throw new ConflictError(
        `Cannot approve document "${jobId}" before structured data is extracted`,
      );
    }
    if (validated.action === 'save' && !updatedExtracted) {
      throw new ConflictError(
        `Cannot save review edits for document "${jobId}" before structured data is extracted`,
      );
    }

    if (updatedExtracted && (validated.fields || validated.lineItems || validated.documentType)) {
      const mergedFields = validated.fields
        ? { ...updatedExtracted.fields, ...validated.fields }
        : updatedExtracted.fields;

      let overallConfidence = updatedExtracted.overallConfidence;
      if (validated.fields) {
        const fieldValues = Object.values(mergedFields);
        if (fieldValues.length > 0) {
          const avg =
            fieldValues.reduce((sum, field) => sum + field.confidence, 0) /
            fieldValues.length;
          overallConfidence = Math.min(1, Math.max(0, Math.round(avg * 1000) / 1000));
        }
      }

      updatedExtracted = ExtractedDocumentSchema.parse({
        ...updatedExtracted,
        documentType: validated.documentType ?? updatedExtracted.documentType,
        fields: mergedFields,
        lineItems: validated.lineItems ?? updatedExtracted.lineItems,
        overallConfidence,
      });
    }

    let nextStatus: DocumentStatus = job.status;
    if (validated.action === 'approve') {
      nextStatus = 'approved';
    } else if (validated.action === 'reject') {
      nextStatus = 'rejected';
    } else if (validated.action === 'save') {
      nextStatus = 'pending_review';
    }

    const updated = await this.repo.updateDocument(jobId, {
      status: nextStatus,
      extractedDoc: updatedExtracted,
      overallConfidence: updatedExtracted?.overallConfidence ?? job.overallConfidence,
      errorMessage: null,
    });

    await this.logAudit(jobId, `review_${validated.action}`, actor, {
      notes: validated.notes,
      status: nextStatus,
    });

    return updated;
  }

  async pushToIntegration(
    jobId: string,
    opts: {
      integrationId?: string;
      targetEntity: string;
      dryRun?: boolean;
      actor?: Actor;
    },
  ): Promise<PushToIntegrationResult> {
    const job = await this.repo.getDocument(jobId);
    if (!job) {
      throw new NotFoundError(`Document "${jobId}" not found`);
    }
    if (!job.extractedDoc) {
      throw new ConflictError(`Document "${jobId}" has no extracted structured data to sync`);
    }

    const settings = await this.settingsService.getSettings();
    const integrationId = opts.integrationId ?? settings.defaultIntegrationId;
    const adapter = this.registry.getIntegration(integrationId);
    if (!adapter) {
      const available = this.registry
        .listIntegrations()
        .map((a) => a.id)
        .join(', ');
      throw new BadInputError(
        `Integration adapter "${integrationId}" not found. Available: [${available}]`,
      );
    }

    if (opts.dryRun) {
      const payload = await adapter.previewPayload(job.extractedDoc, opts.targetEntity);
      return {
        dryRun: true,
        integrationId: adapter.id,
        targetEntity: opts.targetEntity,
        payload,
      };
    }

    if (job.status !== 'approved' && job.status !== 'synced') {
      throw new ConflictError(
        `Document "${jobId}" must be approved before syncing (current status: ${job.status})`,
      );
    }

    const actor = opts.actor ?? DEFAULT_ACTOR;
    const idempotencyKey = `${jobId}:${adapter.id}:${opts.targetEntity}`;
    const previousStatus = job.status;

    await this.repo.updateDocument(jobId, {
      status: 'syncing',
      targetIntegrationId: adapter.id,
      targetEntity: opts.targetEntity,
      errorMessage: null,
    });

    await this.logAudit(jobId, 'sync_started', actor, {
      integrationId: adapter.id,
      targetEntity: opts.targetEntity,
      idempotencyKey,
    });

    const config = this.settingsService.resolvePluginConfig(adapter.id, settings);

    try {
      const rawReceipt = await adapter.pushRecord(job.extractedDoc, opts.targetEntity, {
        documentId: jobId,
        idempotencyKey,
        config,
        sandboxStore: this.sandboxStore,
      });
      const receipt = SyncReceiptSchema.parse(rawReceipt);

      let nextStatus: DocumentStatus;
      let auditAction: string;
      if (receipt.status === 'dry_run') {
        nextStatus = previousStatus;
        auditAction = 'sync_dry_run';
      } else if (receipt.status === 'failed') {
        nextStatus = 'failed';
        auditAction = 'sync_failed';
      } else {
        nextStatus = 'synced';
        auditAction = 'sync_completed';
      }

      const updated = await this.repo.updateDocument(jobId, {
        status: nextStatus,
        targetIntegrationId: adapter.id,
        targetEntity: opts.targetEntity,
        syncReceipt: receipt,
        errorMessage: receipt.errorMessage ?? null,
      });

      await this.logAudit(jobId, auditAction, actor, {
        integrationId: adapter.id,
        targetEntity: opts.targetEntity,
        externalId: receipt.externalId,
        idempotencyKey,
      });

      return {
        dryRun: false,
        job: updated,
        receipt,
      };
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      await this.repo.updateDocument(jobId, {
        status: 'failed',
        errorMessage,
      });
      await this.logAudit(jobId, 'sync_failed', actor, {
        integrationId: adapter.id,
        targetEntity: opts.targetEntity,
        errorMessage,
      });
      throw err;
    }
  }

  async getDocument(jobId: string): Promise<DocumentJob | null> {
    return this.repo.getDocument(jobId);
  }

  async listDocuments(filter?: ListDocumentsFilter): Promise<DocumentJob[]> {
    return this.repo.listDocuments(filter);
  }

  async getAuditEvents(documentId: string): Promise<AuditEvent[]> {
    return this.repo.getAuditEvents(documentId);
  }

  async getSettings(opts?: { maskSensitive?: boolean }): Promise<AppSettings> {
    return this.settingsService.getSettings(opts);
  }

  async updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    return this.settingsService.updateSettings(patch);
  }

  async listSandboxErpRecords(): Promise<SandboxErpRecord[]> {
    return this.sandboxStore.listSandboxErpRecords();
  }

  async getSystemStatus(): Promise<SystemStatus> {
    const settings = await this.settingsService.getSettings();
    const plugins = await this.registry.healthCheckAll(settings);
    return {
      plugins,
      queue: this.jobRunner.getStats(),
      settings: maskSensitiveSettings(settings),
    };
  }

  async waitForIdle(): Promise<void> {
    await this.jobRunner.waitForIdle();
  }
}
