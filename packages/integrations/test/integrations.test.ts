import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
  BadInputError,
  InMemoryJobRepository,
  PluginRegistry,
  type ExtractedDocument,
} from '@ocr-mvp/core';
import {
  HubSpotAdapter,
  MockERPAdapter,
  WebhookAdapter,
  registerDefaultIntegrations,
} from '../src/index.js';

const sampleInvoiceDoc: ExtractedDocument = {
  documentType: 'invoice',
  fields: {
    vendorName: { value: 'Acme Supplies Ltd.', confidence: 0.96 },
    invoiceNumber: { value: 'INV-2026-0042', confidence: 0.98 },
    invoiceDate: { value: '2026-04-01', confidence: 0.94 },
    dueDate: { value: '2026-05-01', confidence: 0.92 },
    currency: { value: 'USD', confidence: 0.99 },
    subtotal: { value: 1000, confidence: 0.95 },
    taxAmount: { value: 100, confidence: 0.93 },
    totalAmount: { value: 1100, confidence: 0.97 },
  },
  lineItems: [
    { description: 'Thermal Paper Rolls', quantity: 10, unitPrice: 100, total: 1000 },
  ],
  overallConfidence: 0.96,
  warnings: ['Verify shipping address'],
  extractedBy: { mode: 'mcp_harness', actor: 'test-suite' },
};

const sampleContactDoc: ExtractedDocument = {
  documentType: 'contact',
  fields: {
    fullName: { value: 'Jane Doe', confidence: 0.97 },
    company: { value: 'Globex Corp', confidence: 0.95 },
    jobTitle: { value: 'VP of Operations', confidence: 0.91 },
    email: { value: 'jane.doe@globex.example', confidence: 0.99 },
    phone: { value: '+1-555-0199', confidence: 0.93 },
    website: { value: 'https://globex.example', confidence: 0.9 },
    address: { value: '742 Evergreen Terrace', confidence: 0.88 },
  },
  lineItems: [],
  overallConfidence: 0.94,
  warnings: [],
  extractedBy: { mode: 'local-heuristic', actor: 'test-suite' },
};

describe('MockERPAdapter', () => {
  it('previews mapped invoice payload and pushes idempotently via constructor-injected SandboxErpStore', async () => {
    const repo = new InMemoryJobRepository();
    const adapter = new MockERPAdapter(repo);

    const health = await adapter.healthCheck();
    assert.equal(health.ok, true);

    const preview = await adapter.previewPayload(sampleInvoiceDoc, 'invoice');
    assert.equal(preview.vendor, 'Acme Supplies Ltd.');
    assert.equal(preview.number, 'INV-2026-0042');
    assert.equal(preview.date, '2026-04-01');
    assert.equal(preview.currency, 'USD');
    assert.equal(preview.total, 1100);
    assert.equal((preview.lineItems as unknown[]).length, 1);
    assert.deepEqual(preview.warnings, ['Verify shipping address']);

    const first = await adapter.pushRecord(sampleInvoiceDoc, 'invoice', {
      documentId: 'doc-1',
      idempotencyKey: 'idem-key-001',
    });
    assert.equal(first.status, 'synced');
    assert.equal(first.integrationId, 'mock-erp');
    assert.equal(first.idempotencyKey, 'idem-key-001');
    assert.ok(first.externalId.startsWith('erp_invoice_'));

    const second = await adapter.pushRecord(sampleInvoiceDoc, 'invoice', {
      documentId: 'doc-1',
      idempotencyKey: 'idem-key-001',
    });
    assert.equal(second.status, 'synced');
    assert.equal(second.externalId, first.externalId);

    const stored = await repo.listSandboxErpRecords();
    assert.equal(stored.length, 1);
    assert.equal(stored[0].externalId, first.externalId);
  });

  it('falls back to ctx.sandboxStore when constructed without defaultSandboxStore', async () => {
    const adapter = new MockERPAdapter();
    const repo = new InMemoryJobRepository();

    const receipt = await adapter.pushRecord(sampleInvoiceDoc, 'invoice', {
      documentId: 'doc-1b',
      idempotencyKey: 'idem-ctx-fallback',
      sandboxStore: repo,
    });
    assert.equal(receipt.status, 'synced');
    const stored = await repo.listSandboxErpRecords();
    assert.equal(stored.length, 1);
    assert.equal(stored[0].externalId, receipt.externalId);
  });

  it('supports fallback date/total aliases while prioritizing canonical schema keys', async () => {
    const adapter = new MockERPAdapter();
    const legacyDoc: ExtractedDocument = {
      documentType: 'invoice',
      fields: {
        vendorName: { value: 'Legacy Co', confidence: 0.9 },
        issueDate: { value: '2026-01-15', confidence: 0.9 },
        date: { value: '2026-01-01', confidence: 0.8 },
        total: { value: 250, confidence: 0.95 },
      },
      lineItems: [],
      overallConfidence: 0.9,
      warnings: [],
      extractedBy: { mode: 'local-heuristic', actor: 'test-suite' },
    };

    const preview = await adapter.previewPayload(legacyDoc, 'invoice');
    assert.equal(preview.date, '2026-01-15');
    assert.equal(preview.total, 250);
  });

  it('throws BadInputError when neither constructor store nor ctx.sandboxStore is provided', async () => {
    const adapter = new MockERPAdapter();
    await assert.rejects(
      () =>
        adapter.pushRecord(sampleInvoiceDoc, 'invoice', {
          documentId: 'doc-1',
          idempotencyKey: 'idem-no-store',
        }),
      (err: unknown) =>
        err instanceof BadInputError &&
        /requires a SandboxErpStore via constructor or ctx\.sandboxStore/i.test(err.message),
    );
  });

  it('throws BadInputError on unsupported targetEntity for previewPayload and pushRecord', async () => {
    const repo = new InMemoryJobRepository();
    const adapter = new MockERPAdapter(repo);

    await assert.rejects(
      () => adapter.previewPayload(sampleInvoiceDoc, 'invalid_entity'),
      (err: unknown) => err instanceof BadInputError,
    );
    await assert.rejects(
      () =>
        adapter.pushRecord(sampleInvoiceDoc, 'invalid_entity', {
          documentId: 'doc-1',
          idempotencyKey: 'idem-bad-entity',
        }),
      (err: unknown) => err instanceof BadInputError,
    );
  });
});

describe('WebhookAdapter', () => {
  it('previews envelope and sends HMAC-SHA256 signed POST with X-Idempotency-Key', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedInit = init;
      return new Response(JSON.stringify({ id: 'wh_evt_123' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const adapter = new WebhookAdapter(mockFetch);

    assert.equal((await adapter.healthCheck()).ok, false);
    assert.equal((await adapter.healthCheck({ url: 'https://hooks.example/ocr' })).ok, true);

    const preview = await adapter.previewPayload(sampleInvoiceDoc, 'invoice');
    assert.equal(preview.event, 'ocr.document.synced');
    assert.equal(preview.entity, 'invoice');
    assert.equal((preview.fields as Record<string, unknown>).invoiceNumber, 'INV-2026-0042');

    const secret = 'super-secret-signing-key';
    const receipt = await adapter.pushRecord(sampleInvoiceDoc, 'invoice', {
      documentId: 'doc-2',
      idempotencyKey: 'idem-wh-001',
      config: {
        url: 'https://hooks.example/ocr',
        secret,
        headers: { 'X-Custom-Header': 'ocr-mvp' },
      },
    });

    assert.equal(capturedUrl, 'https://hooks.example/ocr');
    assert.equal(capturedInit?.method, 'POST');
    const headers = capturedInit?.headers as Record<string, string>;
    assert.equal(headers['X-Idempotency-Key'], 'idem-wh-001');
    assert.equal(headers['X-Custom-Header'], 'ocr-mvp');

    const expectedSig =
      'sha256=' +
      createHmac('sha256', secret)
        .update(String(capturedInit?.body))
        .digest('hex');
    assert.equal(headers['X-OCR-Signature'], expectedSig);

    assert.equal(receipt.status, 'synced');
    assert.equal(receipt.externalId, 'wh_evt_123');
  });

  it('returns failed SyncReceipt on HTTP 500 response', async () => {
    const mockFetch: typeof fetch = async () =>
      new Response('Internal Server Error', { status: 500 });

    const adapter = new WebhookAdapter(mockFetch);
    const receipt = await adapter.pushRecord(sampleInvoiceDoc, 'invoice', {
      documentId: 'doc-3',
      idempotencyKey: 'idem-wh-500',
      config: { url: 'https://hooks.example/fail' },
    });

    assert.equal(receipt.status, 'failed');
    assert.match(receipt.errorMessage ?? '', /500/);
    assert.equal((receipt.responsePayload as Record<string, unknown>).statusCode, 500);
  });

  it('throws BadInputError on unsupported targetEntity for previewPayload and pushRecord', async () => {
    const adapter = new WebhookAdapter();
    await assert.rejects(
      () => adapter.previewPayload(sampleInvoiceDoc, 'invalid_entity'),
      (err: unknown) => err instanceof BadInputError,
    );
    await assert.rejects(
      () =>
        adapter.pushRecord(sampleInvoiceDoc, 'invalid_entity', {
          documentId: 'doc-3',
          idempotencyKey: 'idem-wh-bad',
          config: { url: 'https://hooks.example/ocr' },
        }),
      (err: unknown) => err instanceof BadInputError,
    );
  });
});

describe('HubSpotAdapter', () => {
  it('maps contact, company, and deal payloads into HubSpot v3 properties', async () => {
    const adapter = new HubSpotAdapter();

    const contactPayload = await adapter.previewPayload(sampleContactDoc, 'contact');
    assert.deepEqual(contactPayload.properties, {
      firstname: 'Jane',
      lastname: 'Doe',
      email: 'jane.doe@globex.example',
      phone: '+1-555-0199',
      company: 'Globex Corp',
      jobtitle: 'VP of Operations',
      website: 'https://globex.example',
      address: '742 Evergreen Terrace',
    });

    const companyPayload = await adapter.previewPayload(sampleContactDoc, 'company');
    assert.deepEqual(companyPayload.properties, {
      name: 'Globex Corp',
      domain: 'globex.example',
      phone: '+1-555-0199',
      address: '742 Evergreen Terrace',
    });

    const dealPayload = await adapter.previewPayload(sampleInvoiceDoc, 'deal');
    assert.deepEqual(dealPayload.properties, {
      dealname: 'Acme Supplies Ltd. - INV-2026-0042',
      amount: 1100,
      closedate: '2026-05-01',
      pipeline: 'default',
      dealstage: 'appointmentscheduled',
    });
  });

  it('defaults to dry_run when dryRun is not false or apiKey is missing', async () => {
    let fetchCalled = false;
    const adapter = new HubSpotAdapter(async () => {
      fetchCalled = true;
      return new Response('{}', { status: 200 });
    });

    const receipt = await adapter.pushRecord(sampleContactDoc, 'contact', {
      documentId: 'doc-4',
      idempotencyKey: 'idem-hs-dry-1234',
      config: {},
    });

    assert.equal(fetchCalled, false);
    assert.equal(receipt.status, 'dry_run');
    assert.ok(receipt.externalId.startsWith('dry_run_'));
  });

  it('performs live POST to HubSpot CRM v3 when dryRun is false and apiKey is provided', async () => {
    let capturedUrl = '';
    let capturedAuth = '';

    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      const headers = init?.headers as Record<string, string>;
      capturedAuth = headers.Authorization;
      return new Response(JSON.stringify({ id: '987654321' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const adapter = new HubSpotAdapter(mockFetch);
    const receipt = await adapter.pushRecord(sampleInvoiceDoc, 'deal', {
      documentId: 'doc-5',
      idempotencyKey: 'idem-hs-live-001',
      config: {
        apiKey: 'pat-na1-test-token',
        dryRun: false,
      },
    });

    assert.equal(capturedUrl, 'https://api.hubapi.com/crm/v3/objects/deals');
    assert.equal(capturedAuth, 'Bearer pat-na1-test-token');
    assert.equal(receipt.status, 'synced');
    assert.equal(receipt.externalId, '987654321');
  });

  it('throws BadInputError on unsupported targetEntity for previewPayload and pushRecord', async () => {
    const adapter = new HubSpotAdapter();
    await assert.rejects(
      () => adapter.previewPayload(sampleInvoiceDoc, 'invalid_entity'),
      (err: unknown) => err instanceof BadInputError,
    );
    await assert.rejects(
      () =>
        adapter.pushRecord(sampleInvoiceDoc, 'invalid_entity', {
          documentId: 'doc-5',
          idempotencyKey: 'idem-hs-bad',
        }),
      (err: unknown) => err instanceof BadInputError,
    );
  });

  it('registers all default integrations into PluginRegistry and injects sandboxStore', async () => {
    const repo = new InMemoryJobRepository();
    const registry = registerDefaultIntegrations(new PluginRegistry(), { sandboxStore: repo });
    const erp = registry.getIntegration('mock-erp');
    assert.ok(erp);
    assert.ok(registry.getIntegration('webhook'));
    assert.ok(registry.getIntegration('hubspot'));
    assert.equal(registry.listIntegrations().length, 3);

    const receipt = await erp.pushRecord(sampleInvoiceDoc, 'invoice', {
      documentId: 'doc-reg-1',
      idempotencyKey: 'idem-reg-001',
    });
    assert.equal(receipt.status, 'synced');
    assert.equal((await repo.listSandboxErpRecords()).length, 1);
  });
});
