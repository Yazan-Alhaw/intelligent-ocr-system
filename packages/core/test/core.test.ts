import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  AppSettingsSchema,
  assertSafeUpload,
  BackgroundJobRunner,
  BadInputError,
  ConflictError,
  DEFAULT_APP_SETTINGS,
  DocumentJob,
  DomainError,
  ExtractedDocumentSchema,
  ForbiddenError,
  getDocumentJsonSchema,
  inferMimeType,
  InMemoryFileStorage,
  InMemoryJobRepository,
  IntegrationAdapter,
  isPathStrictlyInsideDir,
  maskSensitiveSettings,
  MCP_HARNESS_OCR_CATALOG_ENTRY,
  NotFoundError,
  OCRProvider,
  AIProvider,
  PluginRegistry,
  resolveCanonicalDir,
  resolvePluginConfig,
  sanitizeDispositionFilename,
  SettingsService,
  SqliteJobRepository,
  withBusyRetry,
  WorkflowEngine,
} from '../src/index.js';

describe('1. Contracts & JSON Schema Generation', () => {
  it('validates settings defaults and masks sensitive secrets', () => {
    const parsed = AppSettingsSchema.parse({
      aiApi: { apiKey: 'sk-secret-1234567890' },
      webhook: { secret: 'whsec_abcdef' },
      hubspot: { apiKey: 'pat' },
    });
    assert.equal(parsed.autoApproveThreshold, DEFAULT_APP_SETTINGS.autoApproveThreshold);
    assert.equal(parsed.requireReview, true);

    const masked = maskSensitiveSettings(parsed);
    assert.equal(masked.aiApi.apiKey, '****7890');
    assert.equal(masked.webhook.secret, '****cdef');
    assert.equal(masked.hubspot.apiKey, '****');
  });

  it('generates clean JSON schemas for all supported document types', () => {
    for (const docType of ['invoice', 'receipt', 'purchase_order', 'contact', 'generic'] as const) {
      const schema = getDocumentJsonSchema(docType) as {
        properties: { documentType: { const: string }; fields: { properties: Record<string, unknown> } };
      };
      assert.equal(schema.properties.documentType.const, docType);
      assert.ok(Object.keys(schema.properties.fields.properties).length >= 5);
    }
  });

  it('validates ExtractedDocumentSchema and rejects invalid confidence', () => {
    const valid = ExtractedDocumentSchema.parse({
      documentType: 'invoice',
      fields: {
        vendorName: { value: 'Acme Corp', confidence: 0.96, sourceText: 'Acme Corp' },
        totalAmount: { value: 1250.5, confidence: 0.91 },
      },
      lineItems: [{ description: 'Consulting', quantity: 5, unitPrice: 250.1, total: 1250.5 }],
      overallConfidence: 0.93,
      warnings: [],
      extractedBy: { mode: 'mcp_harness', actor: 'claude-code' },
    });
    assert.equal(valid.documentType, 'invoice');

    assert.throws(() => {
      ExtractedDocumentSchema.parse({
        ...valid,
        overallConfidence: 1.5,
      });
    });
  });
});

describe('2. PluginRegistry OCR Routing', () => {
  const makeOcr = (
    id: string,
    supportedMimeTypes: string[],
    capabilities: OCRProvider['capabilities'],
  ): OCRProvider => ({
    id,
    name: id,
    version: '1.0.0',
    supportedMimeTypes,
    capabilities,
    async healthCheck() {
      return { ok: true, details: 'ready' };
    },
    async extract() {
      return {
        providerId: id,
        rawText: 'sample',
        markdown: 'sample',
        pages: [{ pageNumber: 1, text: 'sample', blocks: [] }],
        averageConfidence: 0.95,
        durationMs: 1,
      };
    },
  });

  it('routes by explicit providerId, exact MIME, wildcard MIME, and capability preference', () => {
    const registry = new PluginRegistry();
    registry.registerOCR(makeOcr('pdf-text', ['application/pdf'], ['fast-text']));
    registry.registerOCR(makeOcr('tesseract', ['image/*'], ['image-ocr']));
    registry.registerOCR(makeOcr('vlm-ocr', ['image/*', 'application/pdf'], ['vlm', 'complex-layout']));
    registry.registerOCR(makeOcr('fallback', ['*/*'], ['fast-text']));

    // Explicit providerId
    assert.equal(registry.resolveOCR('image/png', { providerId: 'pdf-text' }).id, 'pdf-text');

    // Exact MIME beats wildcard when no capability requested
    assert.equal(registry.resolveOCR('application/pdf').id, 'pdf-text');

    // Wildcard image/* beats */*
    assert.equal(registry.resolveOCR('image/png').id, 'tesseract');

    // Capability preference selects vlm-ocr for complex-layout
    assert.equal(
      registry.resolveOCR('application/pdf', { preferCapability: 'complex-layout' }).id,
      'vlm-ocr',
    );
    assert.equal(
      registry.resolveOCR('image/jpeg', { preferCapability: 'vlm' }).id,
      'vlm-ocr',
    );

    // Catch-all wildcard fallback
    assert.equal(registry.resolveOCR('text/plain').id, 'fallback');

    // Unknown explicit provider throws
    assert.throws(() => registry.resolveOCR('image/png', { providerId: 'missing' }), /not found/);
  });
});

describe('3. SqliteJobRepository (WAL, CRUD, Idempotency, Busy Retry, Concurrency)', () => {
  it('verifies WAL mode, CRUD, audit events, settings, and idempotent sandbox ERP records', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ocr-mvp-sqlite-'));
    const dbPath = path.join(tmpDir, 'test.sqlite');
    const repo = new SqliteJobRepository(dbPath);

    try {
      assert.equal(repo.getJournalMode(), 'wal');

      const now = new Date().toISOString();
      const job: DocumentJob = {
        id: 'doc-1',
        filename: 'invoice.pdf',
        mimeType: 'application/pdf',
        filePath: '/tmp/invoice.pdf',
        fileSize: 1024,
        sha256: 'abc123',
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

      await repo.createDocument(job);
      const fetched = await repo.getDocument('doc-1');
      assert.equal(fetched?.filename, 'invoice.pdf');

      const updated = await repo.updateDocument('doc-1', { status: 'ocr_completed' });
      assert.equal(updated.status, 'ocr_completed');

      const listed = await repo.listDocuments({ status: 'ocr_completed' });
      assert.equal(listed.length, 1);

      await repo.appendAuditEvent({
        id: 'ev-1',
        documentId: 'doc-1',
        actorType: 'system',
        actorId: 'test',
        action: 'ocr_completed',
        payload: { pages: 1 },
        createdAt: now,
      });
      const events = await repo.getAuditEvents('doc-1');
      assert.equal(events.length, 1);
      assert.equal(events[0].action, 'ocr_completed');

      // Settings roundtrip
      const savedSettings = await repo.saveSettings({
        ...DEFAULT_APP_SETTINGS,
        autoApproveThreshold: 0.92,
      });
      assert.equal(savedSettings.autoApproveThreshold, 0.92);
      assert.equal((await repo.getSettings()).autoApproveThreshold, 0.92);

      // Idempotent Sandbox ERP upsert
      const rec1 = await repo.upsertSandboxErpRecord({
        id: 'erp-1',
        idempotencyKey: 'doc-1:mock-erp:invoice',
        documentId: 'doc-1',
        entityType: 'invoice',
        externalId: 'ERP-001',
        payload: { total: 100 },
        createdAt: now,
        updatedAt: now,
      });
      const rec2 = await repo.upsertSandboxErpRecord({
        id: 'erp-2',
        idempotencyKey: 'doc-1:mock-erp:invoice',
        documentId: 'doc-1',
        entityType: 'invoice',
        externalId: 'ERP-002',
        payload: { total: 150 },
        createdAt: now,
        updatedAt: new Date(Date.now() + 10).toISOString(),
      });
      assert.equal(rec2.externalId, rec1.externalId);
      assert.deepEqual(rec2.payload, { total: 150 });
      assert.equal((await repo.listSandboxErpRecords()).length, 1);
    } finally {
      await repo.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('retries transient SQLITE_BUSY errors via withBusyRetry and succeeds', async () => {
    let attempts = 0;
    const result = await withBusyRetry(
      () => {
        attempts += 1;
        if (attempts < 3) {
          const err = new Error('database is locked') as Error & { code?: string };
          err.code = 'SQLITE_BUSY';
          throw err;
        }
        return 'ok';
      },
      { maxRetries: 5, baseDelayMs: 5 },
    );

    assert.equal(result, 'ok');
    assert.equal(attempts, 3);
  });

  it('supports concurrent writes across two SqliteJobRepository instances on the same file', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ocr-mvp-concurrent-'));
    const dbPath = path.join(tmpDir, 'shared.sqlite');
    const repoA = new SqliteJobRepository(dbPath);
    const repoB = new SqliteJobRepository(dbPath);

    try {
      const now = new Date().toISOString();
      const writes: Promise<DocumentJob>[] = [];
      for (let i = 0; i < 20; i += 1) {
        const target = i % 2 === 0 ? repoA : repoB;
        writes.push(
          target.createDocument({
            id: `concurrent-${i}`,
            filename: `file-${i}.pdf`,
            mimeType: 'application/pdf',
            filePath: `/tmp/file-${i}.pdf`,
            fileSize: 100 + i,
            sha256: `hash-${i}`,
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
          }),
        );
      }

      await Promise.all(writes);
      const allFromA = await repoA.listDocuments();
      const allFromB = await repoB.listDocuments();
      assert.equal(allFromA.length, 20);
      assert.equal(allFromB.length, 20);
    } finally {
      await repoA.close();
      await repoB.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('4. BackgroundJobRunner Non-Blocking Concurrency', () => {
  it('enforces concurrency limit and resolves waitForIdle cleanly', async () => {
    const runner = new BackgroundJobRunner({ concurrency: 2 });
    let active = 0;
    let maxActive = 0;

    const tasks = Array.from({ length: 6 }, (_, i) =>
      runner.enqueue(`task-${i}`, async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 15));
        active -= 1;
        return i * 2;
      }),
    );

    // Enqueue returns immediately without blocking
    assert.ok(runner.getStats().running <= 2);
    const results = await Promise.all(tasks);
    await runner.waitForIdle();

    assert.deepEqual(results, [0, 2, 4, 6, 8, 10]);
    assert.equal(maxActive, 2);
    assert.equal(runner.getStats().completed, 6);
    assert.equal(runner.getStats().running, 0);
    assert.equal(runner.getStats().queued, 0);
  });
});

describe('5. WorkflowEngine Full End-to-End Pipeline', () => {
  it('runs ingest -> enqueueOcr -> submitStructuredData -> review -> dryRun & live push', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ocr-mvp-engine-'));
    const uploadsDir = path.join(tmpDir, 'uploads');
    const repo = new InMemoryJobRepository();
    const registry = new PluginRegistry();

    const mockOcr: OCRProvider = {
      id: 'mock-ocr',
      name: 'Mock OCR',
      version: '1.0.0',
      supportedMimeTypes: ['*/*'],
      capabilities: ['fast-text'],
      async healthCheck() {
        return { ok: true };
      },
      async extract(input) {
        await new Promise((r) => setTimeout(r, 10));
        return {
          providerId: 'mock-ocr',
          rawText: `Invoice #INV-42 for ${input.filename}\nTotal: $500.00`,
          markdown: `# Invoice #INV-42\nTotal: **$500.00**`,
          pages: [{ pageNumber: 1, text: 'Invoice #INV-42', blocks: [] }],
          averageConfidence: 0.94,
          durationMs: 10,
        };
      },
    };

    const mockAi: AIProvider = {
      id: 'heuristic',
      name: 'Heuristic AI',
      mode: 'local-heuristic',
      async healthCheck() {
        return { ok: true };
      },
      async structureDocument() {
        return {
          documentType: 'invoice',
          fields: {
            invoiceNumber: { value: 'INV-42', confidence: 0.95 },
            totalAmount: { value: 500, confidence: 0.92 },
          },
          lineItems: [],
          overallConfidence: 0.935,
          warnings: [],
          extractedBy: { mode: 'local-heuristic', actor: 'heuristic' },
        };
      },
    };

    const mockErp: IntegrationAdapter = {
      id: 'mock-erp',
      name: 'Mock ERP',
      category: 'erp',
      supportedEntities: ['invoice'],
      async healthCheck() {
        return { ok: true };
      },
      async previewPayload(doc, targetEntity) {
        return {
          entity: targetEntity,
          invoiceNumber: doc.fields.invoiceNumber?.value,
          totalAmount: doc.fields.totalAmount?.value,
        };
      },
      async pushRecord(doc, targetEntity, ctx) {
        const now = new Date().toISOString();
        const payload = await this.previewPayload(doc, targetEntity);
        const externalId = `ERP-${ctx.documentId.slice(0, 8)}`;
        if (ctx.sandboxStore) {
          await ctx.sandboxStore.upsertSandboxErpRecord({
            id: `rec-${ctx.documentId}`,
            idempotencyKey: ctx.idempotencyKey,
            documentId: ctx.documentId,
            entityType: targetEntity,
            externalId,
            payload,
            createdAt: now,
            updatedAt: now,
          });
        }
        return {
          integrationId: 'mock-erp',
          targetEntity,
          externalId,
          idempotencyKey: ctx.idempotencyKey,
          status: 'synced',
          syncedAt: now,
          responsePayload: payload,
        };
      },
    };

    registry.registerOCR(mockOcr);
    registry.registerAI(mockAi);
    registry.registerIntegration(mockErp);

    const engine = new WorkflowEngine({
      repo,
      registry,
      uploadsDir,
    });

    try {
      // 1. Ingest with autoOcr (returns immediately with ocr_queued)
      const queued = await engine.ingestDocument({
        filename: 'sample-invoice.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4 mock content'),
        autoOcr: true,
        actor: { type: 'user', id: 'alice' },
      });
      assert.equal(queued.status, 'ocr_queued');

      // 2. Wait for background OCR to finish
      const afterOcr = await engine.waitForJob(queued.id);
      assert.equal(afterOcr?.status, 'ocr_completed');
      assert.ok(afterOcr?.ocrResult?.markdown.includes('INV-42'));

      // 3. Submit structured data (requireReview defaults to true -> pending_review)
      const structured = await engine.submitStructuredData(
        queued.id,
        {
          documentType: 'invoice',
          fields: {
            invoiceNumber: { value: 'INV-42', confidence: 0.96 },
            totalAmount: { value: 500, confidence: 0.94 },
          },
          lineItems: [{ description: 'Platform License', quantity: 1, unitPrice: 500, total: 500 }],
          overallConfidence: 0.95,
          warnings: [],
          extractedBy: { mode: 'mcp_harness', actor: 'claude-code' },
        },
        { actor: { type: 'mcp_harness', id: 'claude-code' } },
      );
      assert.equal(structured.status, 'pending_review');

      // 4. Dry run preview works before approval and does not mutate status
      const preview = await engine.pushToIntegration(queued.id, {
        integrationId: 'mock-erp',
        targetEntity: 'invoice',
        dryRun: true,
      });
      assert.equal(preview.dryRun, true);
      if (preview.dryRun) {
        assert.equal(preview.payload.invoiceNumber, 'INV-42');
      }
      assert.equal((await engine.getDocument(queued.id))?.status, 'pending_review');

      // 5. Live push before approval is rejected
      await assert.rejects(
        () =>
          engine.pushToIntegration(queued.id, {
            integrationId: 'mock-erp',
            targetEntity: 'invoice',
          }),
        /must be approved/,
      );

      // 6. HITL Review edits field and approves
      const approved = await engine.reviewDocument(
        queued.id,
        {
          action: 'approve',
          fields: {
            totalAmount: { value: 525, confidence: 1.0 },
          },
          notes: 'Adjusted for shipping',
        },
        { type: 'user', id: 'reviewer-1' },
      );
      assert.equal(approved.status, 'approved');
      assert.equal(approved.extractedDoc?.fields.totalAmount.value, 525);

      // 7. Live push to Mock ERP succeeds and records Sandbox ERP entry
      const synced = await engine.pushToIntegration(queued.id, {
        integrationId: 'mock-erp',
        targetEntity: 'invoice',
        actor: { type: 'user', id: 'reviewer-1' },
      });
      assert.equal(synced.dryRun, false);
      if (!synced.dryRun) {
        assert.equal(synced.job.status, 'synced');
        assert.equal(synced.receipt.status, 'synced');
      }

      const erpRecords = await engine.listSandboxErpRecords();
      assert.equal(erpRecords.length, 1);
      assert.equal(erpRecords[0].payload.totalAmount, 525);

      // 8. Verify audit trail and system status
      const audit = await engine.getAuditEvents(queued.id);
      assert.ok(audit.length >= 6);

      const sysStatus = await engine.getSystemStatus();
      assert.equal(sysStatus.plugins.ocr.length, 1);
      assert.equal(sysStatus.plugins.ai.length, 1);
      assert.equal(sysStatus.plugins.integrations.length, 1);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('6. WorkflowEngine QA Fixes', () => {
  const makeMockOcr = (): OCRProvider => ({
    id: 'mock-ocr',
    name: 'Mock OCR',
    version: '1.0.0',
    supportedMimeTypes: ['*/*'],
    capabilities: ['fast-text'],
    async healthCheck() {
      return { ok: true };
    },
    async extract() {
      return {
        providerId: 'mock-ocr',
        rawText: 'Invoice #100\nTotal: $200.00',
        markdown: 'Invoice #100\nTotal: $200.00',
        pages: [{ pageNumber: 1, text: 'Invoice #100', blocks: [] }],
        averageConfidence: 0.9,
        durationMs: 5,
      };
    },
  });

  const makeMockAi = (id: string, mode: 'api' | 'local-heuristic'): AIProvider => ({
    id,
    name: id,
    mode,
    async healthCheck() {
      return { ok: true };
    },
    async structureDocument() {
      return {
        documentType: 'invoice',
        fields: {
          invoiceNumber: { value: '100', confidence: 0.9 },
          totalAmount: { value: 200, confidence: 0.8 },
        },
        lineItems: [],
        overallConfidence: 0.85,
        warnings: [],
        extractedBy: { mode, actor: id },
      };
    },
  });

  it('throws on explicit unknown aiProviderId and honors settings.aiMode without silent heuristic fallback', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ocr-mvp-qa-ai-'));
    const repo = new InMemoryJobRepository();
    const registry = new PluginRegistry();
    registry.registerOCR(makeMockOcr());
    registry.registerAI(makeMockAi('heuristic', 'local-heuristic'));

    const engine = new WorkflowEngine({ repo, registry, uploadsDir: tmpDir });

    try {
      const queued = await engine.ingestDocument({
        filename: 'inv.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('pdf'),
        autoOcr: true,
      });
      await engine.waitForJob(queued.id);

      // 1. Explicit unknown providerId must throw, never fall back to heuristic
      await assert.rejects(
        () => engine.extractWithAI(queued.id, { providerId: 'nonexistent-ai' }),
        /AI provider "nonexistent-ai" not found\. Available: \[heuristic\]/,
      );

      // 2. Switching aiMode to 'api' syncs defaultAiProviderId to 'openai-compatible'
      const apiSettings = await engine.updateSettings({ aiMode: 'api' });
      assert.equal(apiSettings.aiMode, 'api');
      assert.equal(apiSettings.defaultAiProviderId, 'openai-compatible');

      // 3. With aiMode: 'api' and no 'openai-compatible' registered, must throw (not fall back)
      await assert.rejects(
        () => engine.extractWithAI(queued.id),
        /AI provider "openai-compatible" not found\. Available: \[heuristic\]/,
      );

      // 4. Registering 'openai-compatible' allows aiMode: 'api' to select it
      registry.registerAI(makeMockAi('openai-compatible', 'api'));
      const extractedApi = await engine.extractWithAI(queued.id);
      assert.equal(extractedApi.aiProviderId, 'openai-compatible');
      assert.equal(extractedApi.aiMode, 'api');

      // 5. Switching aiMode back to 'heuristic' syncs defaultAiProviderId to 'heuristic'
      const heuristicSettings = await engine.updateSettings({ aiMode: 'heuristic' });
      assert.equal(heuristicSettings.defaultAiProviderId, 'heuristic');

      const extractedHeuristic = await engine.extractWithAI(queued.id);
      assert.equal(extractedHeuristic.aiProviderId, 'heuristic');
      assert.equal(extractedHeuristic.aiMode, 'heuristic');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('preserves stored secrets when masked values or undefined are sent to updateSettings, and allows clearing with empty string', async () => {
    const repo = new InMemoryJobRepository();
    const registry = new PluginRegistry();
    const engine = new WorkflowEngine({ repo, registry });

    await engine.updateSettings({
      aiApi: { baseUrl: 'https://api.example.com/v1', apiKey: 'sk-live-secret-9876', model: 'gpt-4o' },
      webhook: { url: 'https://hooks.example.com', secret: 'whsec_123456', headers: {} },
      hubspot: { apiKey: 'pat', dryRun: true },
    });

    const masked = await engine.getSettings({ maskSensitive: true });
    assert.equal(masked.aiApi.apiKey, '****9876');
    assert.equal(masked.webhook.secret, '****3456');
    assert.equal(masked.hubspot.apiKey, '****');

    // Sending back the masked settings should preserve all real secrets
    const afterMaskedSave = await engine.updateSettings({
      ...masked,
      requireReview: false,
    });
    assert.equal(afterMaskedSave.aiApi.apiKey, 'sk-live-secret-9876');
    assert.equal(afterMaskedSave.webhook.secret, 'whsec_123456');
    assert.equal(afterMaskedSave.hubspot.apiKey, 'pat');
    assert.equal(afterMaskedSave.requireReview, false);

    // Sending undefined preserves secret; sending "" clears secret; sending new value updates it
    const afterPartial = await engine.updateSettings({
      aiApi: { baseUrl: 'https://api.example.com/v1', apiKey: '', model: 'gpt-4o' },
      webhook: { url: 'https://hooks.example.com', secret: 'whsec_new_9999', headers: {} },
      hubspot: { apiKey: undefined as unknown as string, dryRun: false },
    });
    assert.equal(afterPartial.aiApi.apiKey, '');
    assert.equal(afterPartial.webhook.secret, 'whsec_new_9999');
    assert.equal(afterPartial.hubspot.apiKey, 'pat');
  });

  it('keeps job status at previousStatus and logs sync_dry_run when adapter returns dry_run receipt', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ocr-mvp-qa-dryrun-'));
    const repo = new InMemoryJobRepository();
    const registry = new PluginRegistry();

    const dryRunAdapter: IntegrationAdapter = {
      id: 'hubspot',
      name: 'HubSpot',
      category: 'crm',
      supportedEntities: ['deal'],
      async healthCheck() {
        return { ok: true };
      },
      async previewPayload(doc, targetEntity) {
        return { entity: targetEntity, total: doc.fields.totalAmount?.value };
      },
      async pushRecord(_doc, targetEntity, ctx) {
        return {
          integrationId: 'hubspot',
          targetEntity,
          externalId: 'dry-run-preview',
          idempotencyKey: ctx.idempotencyKey,
          status: 'dry_run',
          syncedAt: new Date().toISOString(),
        };
      },
    };

    registry.registerIntegration(dryRunAdapter);
    const engine = new WorkflowEngine({ repo, registry, uploadsDir: tmpDir });

    try {
      const doc = await engine.ingestDocument({
        filename: 'deal.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('deal'),
      });
      await engine.submitStructuredData(
        doc.id,
        {
          documentType: 'invoice',
          fields: { totalAmount: { value: 300, confidence: 0.95 } },
          lineItems: [],
          overallConfidence: 0.95,
          warnings: [],
          extractedBy: { mode: 'mcp_harness', actor: 'agent' },
        },
        { reviewDecision: 'approve' },
      );

      const result = await engine.pushToIntegration(doc.id, {
        integrationId: 'hubspot',
        targetEntity: 'deal',
      });
      assert.equal(result.dryRun, false);
      if (!result.dryRun) {
        assert.equal(result.receipt.status, 'dry_run');
        assert.equal(result.job.status, 'approved');
        assert.equal(result.job.syncReceipt?.status, 'dry_run');
      }

      const events = await engine.getAuditEvents(doc.id);
      assert.ok(events.some((e) => e.action === 'sync_dry_run'));
      assert.ok(!events.some((e) => e.action === 'sync_completed'));
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('rejects approve/save before extraction and recalculates overallConfidence on field edits', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ocr-mvp-qa-review-'));
    const repo = new InMemoryJobRepository();
    const registry = new PluginRegistry();
    const engine = new WorkflowEngine({ repo, registry, uploadsDir: tmpDir });

    try {
      const doc = await engine.ingestDocument({
        filename: 'unextracted.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('raw'),
      });

      await assert.rejects(
        () => engine.reviewDocument(doc.id, { action: 'approve' }),
        new RegExp(`Cannot approve document "${doc.id}" before structured data is extracted`),
      );

      await assert.rejects(
        () => engine.reviewDocument(doc.id, { action: 'save' }),
        new RegExp(`Cannot save review edits for document "${doc.id}" before structured data is extracted`),
      );

      // Submit structured data with initial confidence 0.65
      await engine.submitStructuredData(doc.id, {
        documentType: 'invoice',
        fields: {
          vendorName: { value: 'Acme', confidence: 0.5 },
          invoiceNumber: { value: 'INV-1', confidence: 0.7 },
          totalAmount: { value: 100, confidence: 0.75 },
        },
        lineItems: [],
        overallConfidence: 0.65,
        warnings: [],
        extractedBy: { mode: 'local-heuristic', actor: 'heuristic' },
      });

      // Edit vendorName confidence to 1.0 -> avg of (1.0, 0.7, 0.75) = 2.45 / 3 = 0.816666... -> 0.817
      const saved = await engine.reviewDocument(doc.id, {
        action: 'save',
        fields: {
          vendorName: { value: 'Acme Corp', confidence: 1.0 },
        },
      });
      assert.equal(saved.status, 'pending_review');
      assert.equal(saved.extractedDoc?.overallConfidence, 0.817);
      assert.equal(saved.overallConfidence, 0.817);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('7. Harness OCR Submission & Vision API Config Forwarding', () => {
  it('WorkflowEngine.submitOcrResult transitions uploaded job directly to ocr_completed, populates pages, and logs audit event', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ocr-mvp-submit-ocr-'));
    const repo = new InMemoryJobRepository();
    const registry = new PluginRegistry();
    const engine = new WorkflowEngine({ repo, registry, uploadsDir: tmpDir });

    try {
      const uploaded = await engine.ingestDocument({
        filename: 'scanned-invoice.png',
        mimeType: 'image/png',
        buffer: Buffer.from('fake-png-bytes'),
      });
      assert.equal(uploaded.status, 'uploaded');

      const completed = await engine.submitOcrResult(uploaded.id, {
        markdown: '# Invoice #900\nVendor: Orbit Labs\nTotal: $1,200.00',
      });

      assert.equal(completed.status, 'ocr_completed');
      assert.equal(completed.ocrProviderId, 'mcp-harness');
      assert.equal(completed.errorMessage, null);
      assert.ok(completed.ocrResult);
      assert.equal(completed.ocrResult.providerId, 'mcp-harness');
      assert.equal(completed.ocrResult.rawText, '# Invoice #900\nVendor: Orbit Labs\nTotal: $1,200.00');
      assert.equal(completed.ocrResult.averageConfidence, 0.95);
      assert.equal(completed.ocrResult.durationMs, 0);
      assert.equal(completed.ocrResult.pages.length, 1);
      assert.equal(completed.ocrResult.pages[0].pageNumber, 1);
      assert.equal(completed.ocrResult.pages[0].text, completed.ocrResult.rawText);
      assert.equal(completed.ocrResult.pages[0].confidence, 0.95);
      assert.equal(completed.ocrResult.metadata?.submittedByHarness, true);

      const events = await engine.getAuditEvents(uploaded.id);
      const ocrEvent = events.find((e) => e.action === 'ocr_completed');
      assert.ok(ocrEvent);
      assert.equal(ocrEvent.actorType, 'mcp_harness');
      assert.equal(ocrEvent.actorId, 'mcp-harness');
      assert.equal(ocrEvent.payload?.providerId, 'mcp-harness');
      assert.equal(ocrEvent.payload?.submittedByHarness, true);
      assert.equal(ocrEvent.payload?.pages, 1);

      await assert.rejects(
        () => engine.submitOcrResult('missing-job-id', { markdown: 'test' }),
        /Document "missing-job-id" not found/,
      );
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('PluginRegistry.healthCheckAll(settings) forwards aiConfig to OCRProvider.healthCheck(config)', async () => {
    const registry = new PluginRegistry();
    let receivedConfig: Record<string, unknown> | undefined;

    registry.registerOCR({
      id: 'vlm-ocr',
      name: 'VLM OCR',
      version: '1.0.0',
      supportedMimeTypes: ['image/*'],
      capabilities: ['vlm'],
      async healthCheck(config?: Record<string, unknown>) {
        receivedConfig = config;
        return {
          ok: Boolean(config?.apiKey),
          details: config?.apiKey ? 'configured' : 'missing key',
        };
      },
      async extract() {
        return {
          providerId: 'vlm-ocr',
          rawText: 'ok',
          markdown: 'ok',
          pages: [{ pageNumber: 1, text: 'ok', blocks: [] }],
          averageConfidence: 0.95,
          durationMs: 1,
        };
      },
    });

    const settings = AppSettingsSchema.parse({
      aiApi: {
        baseUrl: 'https://vision.example.com/v1',
        apiKey: 'sk-vision-1234',
        model: 'gpt-4o-mini',
      },
    });

    const health = await registry.healthCheckAll(settings);
    assert.equal(health.ocr.length, 1);
    assert.equal(health.ocr[0].health.ok, true);
    assert.deepEqual(receivedConfig, {
      baseUrl: 'https://vision.example.com/v1',
      apiKey: 'sk-vision-1234',
      model: 'gpt-4o-mini',
    });
  });

  it('WorkflowEngine.enqueueOcr passes settings.aiApi in options.extra.apiConfig', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ocr-mvp-enqueue-cfg-'));
    const repo = new InMemoryJobRepository();
    const registry = new PluginRegistry();
    let capturedExtra: Record<string, unknown> | undefined;

    registry.registerOCR({
      id: 'vlm-ocr',
      name: 'VLM OCR',
      version: '1.0.0',
      supportedMimeTypes: ['*/*'],
      capabilities: ['vlm'],
      async healthCheck() {
        return { ok: true };
      },
      async extract(_input, options) {
        capturedExtra = options?.extra;
        return {
          providerId: 'vlm-ocr',
          rawText: 'parsed',
          markdown: 'parsed',
          pages: [{ pageNumber: 1, text: 'parsed', blocks: [] }],
          averageConfidence: 0.98,
          durationMs: 5,
        };
      },
    });

    const engine = new WorkflowEngine({ repo, registry, uploadsDir: tmpDir });

    try {
      await engine.updateSettings({
        aiApi: {
          baseUrl: 'https://api.example.com/v1',
          apiKey: 'sk-test-key',
          model: 'gpt-4.1-mini',
        },
      });

      const doc = await engine.ingestDocument({
        filename: 'photo.jpg',
        mimeType: 'image/jpeg',
        buffer: Buffer.from('jpg-bytes'),
      });

      await engine.enqueueOcr(doc.id, {
        providerId: 'vlm-ocr',
        options: { extra: { customFlag: true } },
      });
      const completed = await engine.waitForJob(doc.id);

      assert.equal(completed?.status, 'ocr_completed');
      assert.deepEqual(capturedExtra, {
        apiConfig: {
          baseUrl: 'https://api.example.com/v1',
          apiKey: 'sk-test-key',
          model: 'gpt-4.1-mini',
        },
        customFlag: true,
      });
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('8. SOLID Refactoring: Domain Errors, SettingsService, InMemoryFileStorage & File Security', () => {
  it('throws typed DomainError subclasses with accurate statusCode and code', async () => {
    const repo = new InMemoryJobRepository();
    const registry = new PluginRegistry();
    const fileStorage = new InMemoryFileStorage();
    const engine = new WorkflowEngine({ repo, registry, fileStorage });

    // ForbiddenError shape
    const forbidden = new ForbiddenError('Access denied');
    assert.ok(forbidden instanceof DomainError);
    assert.equal(forbidden.statusCode, 403);
    assert.equal(forbidden.code, 'FORBIDDEN');

    // BadInputError: missing buffer & sourceFilePath
    await assert.rejects(
      () => engine.ingestDocument({ filename: 'empty.pdf', mimeType: 'application/pdf' }),
      (err: unknown) =>
        err instanceof BadInputError &&
        err instanceof DomainError &&
        err.statusCode === 400 &&
        err.code === 'BAD_INPUT',
    );

    // BadInputError: missing OCR provider in PluginRegistry
    assert.throws(
      () => registry.resolveOCR('application/pdf', { providerId: 'missing-ocr' }),
      (err: unknown) => err instanceof BadInputError && err.statusCode === 400,
    );
    assert.throws(
      () => registry.resolveOCR('application/pdf'),
      (err: unknown) => err instanceof BadInputError && err.statusCode === 400,
    );

    // NotFoundError: missing document
    await assert.rejects(
      () => engine.enqueueOcr('nonexistent-id'),
      (err: unknown) => err instanceof NotFoundError && err.statusCode === 404 && err.code === 'NOT_FOUND',
    );
    await assert.rejects(
      () => engine.submitOcrResult('nonexistent-id', { markdown: 'hi' }),
      (err: unknown) => err instanceof NotFoundError && err.statusCode === 404,
    );
    await assert.rejects(
      () => engine.reviewDocument('nonexistent-id', { action: 'approve' }),
      (err: unknown) => err instanceof NotFoundError && err.statusCode === 404,
    );

    // ConflictError: extractWithAI before OCR, approve/save before extraction, push before approval
    const doc = await engine.ingestDocument({
      filename: 'test.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4'),
    });

    await assert.rejects(
      () => engine.extractWithAI(doc.id),
      (err: unknown) => err instanceof ConflictError && err.statusCode === 409 && err.code === 'CONFLICT',
    );
    await assert.rejects(
      () => engine.reviewDocument(doc.id, { action: 'approve' }),
      (err: unknown) => err instanceof ConflictError && err.statusCode === 409,
    );
    await assert.rejects(
      () => engine.pushToIntegration(doc.id, { targetEntity: 'invoice' }),
      (err: unknown) => err instanceof ConflictError && err.statusCode === 409,
    );

    // After OCR, missing AI provider -> BadInputError
    await engine.submitOcrResult(doc.id, { markdown: 'Total: $10' });
    await assert.rejects(
      () => engine.extractWithAI(doc.id, { providerId: 'missing-ai' }),
      (err: unknown) => err instanceof BadInputError && err.statusCode === 400,
    );

    // After structured data, missing integration -> BadInputError; unapproved live push -> ConflictError
    await engine.submitStructuredData(doc.id, {
      documentType: 'invoice',
      fields: { totalAmount: { value: 10, confidence: 0.9 } },
      lineItems: [],
      overallConfidence: 0.9,
      warnings: [],
      extractedBy: { mode: 'mcp_harness', actor: 'test' },
    });
    await assert.rejects(
      () => engine.pushToIntegration(doc.id, { integrationId: 'missing-erp', targetEntity: 'invoice' }),
      (err: unknown) => err instanceof BadInputError && err.statusCode === 400,
    );
  });

  it('SettingsService merges pluginConfigs, masks/preserves secrets, and resolves dynamic plugin configs', async () => {
    const repo = new InMemoryJobRepository();
    const settingsService = new SettingsService(repo);

    await settingsService.updateSettings({
      webhook: { url: 'https://hooks.example.com', secret: 'whsec_orig_1234', headers: {} },
      pluginConfigs: {
        'custom-erp': {
          endpoint: 'https://erp.example.com/api',
          apiKey: 'erp-key-9999',
          authToken: 'tok-abcd-5678',
          dbPassword: 'pw',
          webhookSecret: 'sec-xyz-4321',
          retries: 3,
        },
        webhook: {
          timeoutMs: 5000,
        },
      },
    });

    const masked = await settingsService.getSettings({ maskSensitive: true });
    assert.equal(masked.pluginConfigs['custom-erp'].apiKey, '****9999');
    assert.equal(masked.pluginConfigs['custom-erp'].authToken, '****5678');
    assert.equal(masked.pluginConfigs['custom-erp'].dbPassword, '****');
    assert.equal(masked.pluginConfigs['custom-erp'].webhookSecret, '****4321');
    assert.equal(masked.pluginConfigs['custom-erp'].endpoint, 'https://erp.example.com/api');
    assert.equal(masked.pluginConfigs['custom-erp'].retries, 3);

    // Saving masked settings back preserves all secrets in pluginConfigs
    const afterRoundtrip = await settingsService.updateSettings({
      pluginConfigs: {
        'custom-erp': {
          ...masked.pluginConfigs['custom-erp'],
          retries: 5,
        },
      },
    });
    assert.equal(afterRoundtrip.pluginConfigs['custom-erp'].apiKey, 'erp-key-9999');
    assert.equal(afterRoundtrip.pluginConfigs['custom-erp'].authToken, 'tok-abcd-5678');
    assert.equal(afterRoundtrip.pluginConfigs['custom-erp'].dbPassword, 'pw');
    assert.equal(afterRoundtrip.pluginConfigs['custom-erp'].webhookSecret, 'sec-xyz-4321');
    assert.equal(afterRoundtrip.pluginConfigs['custom-erp'].retries, 5);

    // resolvePluginConfig merges legacy webhook config with pluginConfigs['webhook']
    const webhookCfg = resolvePluginConfig('webhook', afterRoundtrip);
    assert.equal(webhookCfg?.url, 'https://hooks.example.com');
    assert.equal(webhookCfg?.secret, 'whsec_orig_1234');
    assert.equal(webhookCfg?.timeoutMs, 5000);

    // resolvePluginConfig returns dynamic config for arbitrary third-party plugins
    const customCfg = settingsService.resolvePluginConfig('custom-erp', afterRoundtrip);
    assert.equal(customCfg?.endpoint, 'https://erp.example.com/api');
    assert.equal(customCfg?.apiKey, 'erp-key-9999');
    assert.equal(resolvePluginConfig('unconfigured-plugin', afterRoundtrip), undefined);
  });

  it('runs WorkflowEngine end-to-end with InMemoryFileStorage and zero disk writes', async () => {
    const repo = new InMemoryJobRepository();
    const fileStorage = new InMemoryFileStorage();
    const registry = new PluginRegistry();
    let capturedBytes: Uint8Array | undefined;
    let capturedApiConfig: Record<string, unknown> | undefined;

    registry.registerOCR({
      id: 'mem-ocr',
      name: 'Memory OCR',
      version: '1.0.0',
      supportedMimeTypes: ['*/*'],
      capabilities: ['fast-text'],
      async healthCheck() {
        return { ok: true };
      },
      async extract(input, options) {
        capturedBytes = input.buffer;
        capturedApiConfig = options?.apiConfig as Record<string, unknown> | undefined;
        return {
          providerId: 'mem-ocr',
          rawText: 'In-memory invoice text',
          markdown: 'In-memory invoice text',
          pages: [{ pageNumber: 1, text: 'In-memory invoice text', blocks: [] }],
          averageConfidence: 0.99,
          durationMs: 1,
        };
      },
    });

    const engine = new WorkflowEngine({ repo, registry, fileStorage });
    const payload = Buffer.from('zero-disk-pdf-payload');
    const queued = await engine.ingestDocument({
      filename: 'zero-disk.pdf',
      mimeType: 'application/pdf',
      buffer: payload,
      autoOcr: true,
    });

    assert.ok(queued.filePath.startsWith('memory://'));
    assert.equal(fileStorage.size(), 1);
    assert.equal(fileStorage.has(queued.filePath), true);

    const completed = await engine.waitForJob(queued.id);
    assert.equal(completed?.status, 'ocr_completed');
    assert.deepEqual(Buffer.from(capturedBytes ?? []), payload);
    assert.ok(capturedApiConfig !== undefined);
    assert.equal(typeof capturedApiConfig?.baseUrl, 'string');
  });

  it('validates uploads, path confinement, and filename sanitization via file-security helpers', async () => {
    // Safe uploads pass
    assert.doesNotThrow(() => assertSafeUpload('invoice.pdf', 'application/pdf', 1024));
    assert.doesNotThrow(() =>
      assertSafeUpload('photo.png', 'image/png', 512, { requireAllowedExtension: true }),
    );

    // Empty file rejected with BadInputError
    assert.throws(
      () => assertSafeUpload('invoice.pdf', 'application/pdf', 0),
      (err: unknown) => err instanceof BadInputError && /empty/i.test(err.message),
    );

    // Dangerous MIME and extensions rejected with BadInputError
    assert.throws(
      () => assertSafeUpload('doc.pdf', 'text/html; charset=utf-8', 100),
      (err: unknown) => err instanceof BadInputError && /Disallowed MIME type/i.test(err.message),
    );
    assert.throws(
      () => assertSafeUpload('xss.svg', 'application/octet-stream', 100),
      (err: unknown) => err instanceof BadInputError && /Disallowed file extension/i.test(err.message),
    );
    assert.throws(
      () => assertSafeUpload('archive.zip', 'application/zip', 100, { requireAllowedExtension: true }),
      (err: unknown) => err instanceof BadInputError && /Allowed document extensions/i.test(err.message),
    );

    // inferMimeType & sanitizeDispositionFilename
    assert.equal(inferMimeType('receipt.JPEG'), 'image/jpeg');
    assert.equal(inferMimeType('unknown.bin'), 'application/octet-stream');
    assert.equal(sanitizeDispositionFilename('../evil"\r\nname.pdf'), 'evil___name.pdf');
    assert.equal(sanitizeDispositionFilename(''), 'download');

    // isPathStrictlyInsideDir & resolveCanonicalDir
    const baseDir = path.resolve(os.tmpdir(), 'ocr-security-base');
    assert.equal(isPathStrictlyInsideDir(path.join(baseDir, 'sub', 'file.pdf'), baseDir), true);
    assert.equal(isPathStrictlyInsideDir(baseDir, baseDir), false);
    assert.equal(isPathStrictlyInsideDir(path.resolve(baseDir, '..', 'escape.pdf'), baseDir), false);
    const canonical = await resolveCanonicalDir(os.tmpdir());
    assert.ok(path.isAbsolute(canonical));

    // Shared MCP harness OCR catalog entry
    assert.equal(MCP_HARNESS_OCR_CATALOG_ENTRY.id, 'mcp-harness');
    assert.equal(MCP_HARNESS_OCR_CATALOG_ENTRY.healthy, true);
  });
});
