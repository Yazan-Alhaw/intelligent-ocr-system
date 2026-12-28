import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { buildApiApp, type ApiAppContext } from '../src/app.js';

describe('@ocr-mvp/api integration tests', () => {
  let tmpDir: string;
  let ctx: ApiAppContext;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ocr-mvp-api-test-'));
    const dbPath = path.join(tmpDir, 'test.sqlite');
    const uploadsDir = path.join(tmpDir, 'uploads');
    const samplesDir = path.join(tmpDir, 'samples');
    await fs.mkdir(samplesDir, { recursive: true });

    ctx = await buildApiApp({
      dbPath,
      uploadsDir,
      samplesDir,
      useWorker: true,
      logger: false,
    });
  });

  after(async () => {
    await ctx.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('GET /api/health and GET /api/plugins return registered plugins and health', async () => {
    const healthRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/health',
    });
    assert.equal(healthRes.statusCode, 200);
    const healthJson = healthRes.json();
    assert.equal(healthJson.ok, true);
    assert.ok(healthJson.status.plugins);
    assert.ok(healthJson.status.queue);
    assert.ok(healthJson.status.settings);

    const pluginsRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/plugins',
    });
    assert.equal(pluginsRes.statusCode, 200);
    const pluginsJson = pluginsRes.json();
    assert.ok(pluginsJson.ocr.some((p: { id: string }) => p.id === 'mock-ocr'));
    assert.ok(pluginsJson.ocr.some((p: { id: string }) => p.id === 'pdf-text'));
    assert.ok(pluginsJson.ocr.some((p: { id: string }) => p.id === 'vlm-ocr'));
    assert.equal(pluginsJson.mcpHarnessOcr?.id, 'mcp-harness');
    assert.equal(pluginsJson.mcpHarnessOcr?.supported, true);
    assert.ok(Array.isArray(pluginsJson.mcpHarnessOcr?.capabilities));
    assert.ok(pluginsJson.ai.some((p: { id: string }) => p.id === 'heuristic'));
    assert.ok(
      pluginsJson.integrations.some((p: { id: string }) => p.id === 'mock-erp'),
    );
    assert.ok(Array.isArray(pluginsJson.health.ocr));
    assert.ok(Array.isArray(pluginsJson.health.ai));
    assert.ok(Array.isArray(pluginsJson.health.integrations));
  });

  it('uploads document via POST /api/documents, runs worker OCR, and streams original file', async () => {
    const sampleInvoiceText = [
      'INVOICE',
      'Vendor: Acme Cloud Corp',
      'Invoice #: INV-2026-0042',
      'Invoice Date: 2026-03-15',
      'Due Date: 2026-04-14',
      'Customer: Northwind Traders',
      'Subtotal: $1,000.00',
      'Tax: $100.00',
      'Total: $1,100.00',
    ].join('\n');

    const uploadRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/documents',
      payload: {
        filename: 'invoice-0042.txt',
        mimeType: 'text/plain',
        base64: Buffer.from(sampleInvoiceText, 'utf8').toString('base64'),
        autoOcr: true,
        ocrProviderId: 'mock-ocr',
      },
    });
    assert.equal(uploadRes.statusCode, 201);
    const uploadJson = uploadRes.json();
    const docId = uploadJson.document.id as string;
    assert.ok(docId);
    assert.equal(uploadJson.document.status, 'ocr_queued');

    const completed = await ctx.engine.waitForJob(docId);
    assert.ok(completed);
    assert.equal(completed.status, 'ocr_completed');

    const getRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/documents/${docId}`,
    });
    assert.equal(getRes.statusCode, 200);
    const getJson = getRes.json();
    assert.equal(getJson.document.status, 'ocr_completed');
    assert.ok(getJson.document.ocrResult.rawText.includes('Acme Cloud Corp'));
    assert.ok(Array.isArray(getJson.auditEvents));
    assert.ok(getJson.auditEvents.length >= 3);

    const fileRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/documents/${docId}/file`,
    });
    assert.equal(fileRes.statusCode, 200);
    assert.match(fileRes.headers['content-type'] as string, /^text\/plain/);
    assert.match(fileRes.headers['content-disposition'] as string, /^inline;/);
    assert.equal(fileRes.headers['x-content-type-options'], 'nosniff');
    assert.equal(
      fileRes.headers['content-security-policy'],
      "default-src 'none'; sandbox",
    );
    assert.equal(fileRes.body, sampleInvoiceText);
  });

  it('extracts with heuristic AI, approves review, dry-runs and live-syncs to mock-erp', async () => {
    const invoiceText = [
      'INVOICE',
      'Vendor: Globex Supply LLC',
      'Invoice Number: INV-9901',
      'Date: 2026-04-01',
      'Total: $250.00',
    ].join('\n');

    const uploadRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/documents',
      payload: {
        filename: 'globex-inv.txt',
        mimeType: 'text/plain',
        base64: Buffer.from(invoiceText, 'utf8').toString('base64'),
        autoOcr: true,
        ocrProviderId: 'mock-ocr',
      },
    });
    assert.equal(uploadRes.statusCode, 201);
    const docId = uploadRes.json().document.id as string;

    const ocrDone = await ctx.engine.waitForJob(docId);
    assert.equal(ocrDone?.status, 'ocr_completed');

    const extractRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/documents/${docId}/extract`,
      payload: {
        providerId: 'heuristic',
        documentTypeHint: 'invoice',
      },
    });
    assert.equal(extractRes.statusCode, 200);
    const extractedDoc = extractRes.json().document;
    assert.ok(
      extractedDoc.status === 'pending_review' ||
        extractedDoc.status === 'approved',
    );
    assert.equal(extractedDoc.extractedDoc.documentType, 'invoice');

    const reviewRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/documents/${docId}/review`,
      payload: {
        action: 'approve',
        notes: 'Verified in API integration test',
      },
    });
    assert.equal(reviewRes.statusCode, 200);
    assert.equal(reviewRes.json().document.status, 'approved');

    const dryRunRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/documents/${docId}/sync`,
      payload: {
        integrationId: 'mock-erp',
        targetEntity: 'invoice',
        dryRun: true,
      },
    });
    assert.equal(dryRunRes.statusCode, 200);
    const dryRunJson = dryRunRes.json();
    assert.equal(dryRunJson.dryRun, true);
    assert.equal(dryRunJson.integrationId, 'mock-erp');
    assert.equal(dryRunJson.targetEntity, 'invoice');
    assert.ok(dryRunJson.payload);

    const liveSyncRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/documents/${docId}/sync`,
      payload: {
        integrationId: 'mock-erp',
        targetEntity: 'invoice',
        dryRun: false,
      },
    });
    assert.equal(liveSyncRes.statusCode, 200);
    const liveSyncJson = liveSyncRes.json();
    assert.equal(liveSyncJson.dryRun, false);
    assert.equal(liveSyncJson.job.status, 'synced');
    assert.equal(liveSyncJson.receipt.status, 'synced');

    const recordsRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/sandbox-erp/records',
    });
    assert.equal(recordsRes.statusCode, 200);
    const records = recordsRes.json().records as Array<{
      documentId: string;
      entityType: string;
      externalId: string;
    }>;
    assert.ok(
      records.some(
        (r) =>
          r.documentId === docId &&
          r.entityType === 'invoice' &&
          Boolean(r.externalId),
      ),
    );
  });

  it('GET /api/settings and PUT /api/settings persist settings and generate mcpConfig', async () => {
    const getRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/settings',
    });
    assert.equal(getRes.statusCode, 200);
    const getJson = getRes.json();
    assert.ok(getJson.settings);
    assert.ok(getJson.mcpConfig?.mcpServers?.['ocr-system-mvp']);
    const mcpServerEntry = getJson.mcpConfig.mcpServers['ocr-system-mvp'];
    assert.equal(mcpServerEntry.command, 'node');
    assert.ok(path.isAbsolute(mcpServerEntry.args[0]));
    assert.match(mcpServerEntry.args[0], /packages[\\/]+mcp-server[\\/]+dist[\\/]+bin\.js$/);
    assert.ok(path.isAbsolute(mcpServerEntry.env.OCR_DB_PATH));

    const putRes = await ctx.app.inject({
      method: 'PUT',
      url: '/api/settings',
      payload: {
        requireReview: false,
        autoApproveThreshold: 0.9,
        aiApi: {
          apiKey: 'sk-test-secret-1234',
        },
      },
    });
    assert.equal(putRes.statusCode, 200);
    const putJson = putRes.json();
    assert.equal(putJson.settings.requireReview, false);
    assert.equal(putJson.settings.autoApproveThreshold, 0.9);
    assert.equal(putJson.settings.aiApi.apiKey, '****1234');

    const verifyRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/settings',
    });
    assert.equal(verifyRes.statusCode, 200);
    assert.equal(verifyRes.json().settings.requireReview, false);
    assert.equal(verifyRes.json().settings.autoApproveThreshold, 0.9);
    assert.equal(verifyRes.json().settings.aiApi.apiKey, '****1234');
  });

  it('rejects disallowed sample extensions (400) and unapproved syncs (409)', async () => {
    const samplesDir = path.join(tmpDir, 'samples');
    await fs.writeFile(path.join(samplesDir, 'script.mjs'), 'console.log("nope");', 'utf8');

    const badSampleRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/documents/sample/script.mjs',
    });
    assert.equal(badSampleRes.statusCode, 400);

    const uploadRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/documents',
      payload: {
        filename: 'unapproved-inv.txt',
        mimeType: 'text/plain',
        base64: Buffer.from('INVOICE\nVendor: Unapproved Co\nTotal: $99.00', 'utf8').toString('base64'),
        autoOcr: true,
        ocrProviderId: 'mock-ocr',
      },
    });
    const docId = uploadRes.json().document.id as string;
    await ctx.engine.waitForJob(docId);

    // Ensure requireReview=true so extract lands in pending_review
    await ctx.app.inject({
      method: 'PUT',
      url: '/api/settings',
      payload: { requireReview: true },
    });
    const extractRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/documents/${docId}/extract`,
      payload: { providerId: 'heuristic' },
    });
    assert.equal(extractRes.json().document.status, 'pending_review');

    const syncRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/documents/${docId}/sync`,
      payload: { integrationId: 'mock-erp', targetEntity: 'invoice', dryRun: false },
    });
    assert.equal(syncRes.statusCode, 409);
  });

  it('rejects dangerous active-content uploads (html, svg) and 0-byte uploads with 400', async () => {
    const htmlRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/documents',
      payload: {
        filename: 'evil.html',
        mimeType: 'text/html',
        base64: Buffer.from('<script>alert(1)</script>', 'utf8').toString('base64'),
      },
    });
    assert.equal(htmlRes.statusCode, 400);

    const svgRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/documents',
      payload: {
        filename: 'vector.svg',
        mimeType: 'image/svg+xml',
        base64: Buffer.from('<svg onload="alert(1)"></svg>', 'utf8').toString('base64'),
      },
    });
    assert.equal(svgRes.statusCode, 400);

    const disguisedExtRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/documents',
      payload: {
        filename: 'evil.html',
        mimeType: 'text/plain',
        base64: Buffer.from('<script>alert(1)</script>', 'utf8').toString('base64'),
      },
    });
    assert.equal(disguisedExtRes.statusCode, 400);

    const boundary = '----testboundary0byte';
    const emptyMultipartBody = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="file"; filename="empty.txt"',
      'Content-Type: text/plain',
      '',
      '',
      `--${boundary}--`,
      '',
    ].join('\r\n');

    const emptyMultipartRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/documents',
      headers: {
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: emptyMultipartBody,
    });
    assert.equal(emptyMultipartRes.statusCode, 400);
  });

  it('forces attachment and octet-stream with security headers for non-inline MIME types on GET /api/documents/:id/file', async () => {
    const uploadRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/documents',
      payload: {
        filename: 'data"export.json',
        mimeType: 'application/json',
        base64: Buffer.from('{"ok":true}', 'utf8').toString('base64'),
      },
    });
    assert.equal(uploadRes.statusCode, 201);
    const docId = uploadRes.json().document.id as string;

    const fileRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/documents/${docId}/file`,
    });
    assert.equal(fileRes.statusCode, 200);
    assert.equal(fileRes.headers['content-type'], 'application/octet-stream');
    assert.equal(
      fileRes.headers['content-disposition'],
      'attachment; filename="data_export.json"',
    );
    assert.equal(fileRes.headers['x-content-type-options'], 'nosniff');
    assert.equal(
      fileRes.headers['content-security-policy'],
      "default-src 'none'; sandbox",
    );
  });

  it('GET /api/settings -> PUT /api/settings round-trip preserves real secrets', async () => {
    const setRes = await ctx.app.inject({
      method: 'PUT',
      url: '/api/settings',
      payload: {
        aiApi: {
          apiKey: 'sk-real-secret-9876',
        },
      },
    });
    assert.equal(setRes.statusCode, 200);
    assert.equal(setRes.json().settings.aiApi.apiKey, '****9876');

    const getRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/settings',
    });
    assert.equal(getRes.statusCode, 200);
    const maskedSettings = getRes.json().settings;
    assert.equal(maskedSettings.aiApi.apiKey, '****9876');

    const roundTripRes = await ctx.app.inject({
      method: 'PUT',
      url: '/api/settings',
      payload: {
        ...maskedSettings,
        requireReview: true,
      },
    });
    assert.equal(roundTripRes.statusCode, 200);
    assert.equal(roundTripRes.json().settings.aiApi.apiKey, '****9876');

    const unmasked = await ctx.engine.getSettings({ maskSensitive: false });
    assert.equal(unmasked.aiApi.apiKey, 'sk-real-secret-9876');
  });

  it('maps unknown aiProviderId (400), unsupported targetEntity (400), and approving unextracted doc (409)', async () => {
    const uploadRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/documents',
      payload: {
        filename: 'mapping-test.txt',
        mimeType: 'text/plain',
        base64: Buffer.from('INVOICE\nVendor: Mapping Co\nTotal: $50.00', 'utf8').toString('base64'),
        autoOcr: true,
        ocrProviderId: 'mock-ocr',
      },
    });
    assert.equal(uploadRes.statusCode, 201);
    const docId = uploadRes.json().document.id as string;
    await ctx.engine.waitForJob(docId);

    const approveUnextractedRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/documents/${docId}/review`,
      payload: { action: 'approve' },
    });
    assert.equal(approveUnextractedRes.statusCode, 409);

    const badAiRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/documents/${docId}/extract`,
      payload: { providerId: 'nonexistent-ai-provider' },
    });
    assert.equal(badAiRes.statusCode, 400);

    const extractRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/documents/${docId}/extract`,
      payload: { providerId: 'heuristic', autoApprove: true },
    });
    assert.equal(extractRes.statusCode, 200);

    const approveRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/documents/${docId}/review`,
      payload: { action: 'approve' },
    });
    assert.equal(approveRes.statusCode, 200);

    const badEntityRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/documents/${docId}/sync`,
      payload: {
        integrationId: 'mock-erp',
        targetEntity: 'unsupported_entity',
        dryRun: true,
      },
    });
    assert.equal(badEntityRes.statusCode, 400);
  });

  it('HubSpot default dry-run push keeps document status approved and returns receipt.status === dry_run', async () => {
    const uploadRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/documents',
      payload: {
        filename: 'hubspot-contact.txt',
        mimeType: 'text/plain',
        base64: Buffer.from(
          'INVOICE\nVendor: HubSpot Test Co\nCustomer: Jane Doe\nTotal: $120.00',
          'utf8',
        ).toString('base64'),
        autoOcr: true,
        ocrProviderId: 'mock-ocr',
      },
    });
    assert.equal(uploadRes.statusCode, 201);
    const docId = uploadRes.json().document.id as string;
    await ctx.engine.waitForJob(docId);

    const extractRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/documents/${docId}/extract`,
      payload: { providerId: 'heuristic' },
    });
    assert.equal(extractRes.statusCode, 200);

    const approveRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/documents/${docId}/review`,
      payload: { action: 'approve' },
    });
    assert.equal(approveRes.statusCode, 200);
    assert.equal(approveRes.json().document.status, 'approved');

    const syncRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/documents/${docId}/sync`,
      payload: {
        integrationId: 'hubspot',
        targetEntity: 'contact',
      },
    });
    assert.equal(syncRes.statusCode, 200);
    const syncJson = syncRes.json();
    assert.equal(syncJson.receipt.status, 'dry_run');
    assert.equal(syncJson.job.status, 'approved');

    const getRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/documents/${docId}`,
    });
    assert.equal(getRes.statusCode, 200);
    assert.equal(getRes.json().document.status, 'approved');
  });

  it('POST /api/documents/:id/ocr/submit transitions document to ocr_completed and GET /api/documents/:id returns ocrInspection', async () => {
    const uploadRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/documents',
      payload: {
        filename: 'scanned-receipt.png',
        mimeType: 'image/png',
        base64: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64'),
        autoOcr: false,
      },
    });
    assert.equal(uploadRes.statusCode, 201);
    const docId = uploadRes.json().document.id as string;
    assert.equal(uploadRes.json().document.status, 'uploaded');

    const submitRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/documents/${docId}/ocr/submit`,
      payload: {
        markdown: '# Receipt\n\nVendor: Harness Coffee\nTotal: $14.50',
      },
    });
    assert.equal(submitRes.statusCode, 200);
    const submitJson = submitRes.json();
    assert.equal(submitJson.document.status, 'ocr_completed');
    assert.equal(submitJson.document.ocrProviderId, 'mcp-harness');
    assert.ok(submitJson.document.ocrResult.markdown.includes('Harness Coffee'));

    const getRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/documents/${docId}`,
    });
    assert.equal(getRes.statusCode, 200);
    const getJson = getRes.json();
    assert.equal(getJson.document.status, 'ocr_completed');
    assert.ok(getJson.ocrInspection);
    assert.equal(getJson.ocrInspection.category, 'image');
    assert.equal(getJson.ocrInspection.needsVisualOcr, true);
  });
});
