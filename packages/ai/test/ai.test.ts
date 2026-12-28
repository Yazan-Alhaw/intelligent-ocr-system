import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getDocumentJsonSchema, PluginRegistry, type DocumentType, type OCRResult } from '@ocr-mvp/core';
import {
  HeuristicRuleAIProvider,
  OpenAICompatibleAIProvider,
  extractAndValidateJson,
  registerDefaultAIProviders,
} from '../src/index.js';

function makeOcrResult(markdown: string, rawText = markdown): OCRResult {
  return {
    providerId: 'mock-ocr',
    rawText,
    markdown,
    pages: [{ pageNumber: 1, text: rawText, blocks: [] }],
    averageConfidence: 0.95,
    durationMs: 12,
  };
}

describe('HeuristicRuleAIProvider', () => {
  const provider = new HeuristicRuleAIProvider();

  it('extracts structured fields and line items from invoice markdown', async () => {
    const invoiceMarkdown = `# INVOICE
**Vendor:** Acme Cloud Solutions LLC
**Invoice Number:** INV-2026-042
**Bill To:** Northwind Traders Inc.
**Issue Date:** 2026-03-01
**Due Date:** 2026-03-31

| Description | Qty | Unit Price | Total |
| --- | --- | --- | --- |
| Enterprise OCR API | 2 | $400.00 | $800.00 |
| Dedicated Support | 1 | $250.00 | $250.00 |

**Subtotal:** $1,050.00
**Tax:** $105.00
**Total:** $1,155.00
`;

    const result = await provider.structureDocument({
      ocrResult: makeOcrResult(invoiceMarkdown),
      filename: 'invoice_042.pdf',
    });

    assert.equal(result.documentType, 'invoice');
    assert.equal(result.fields.vendorName?.value, 'Acme Cloud Solutions LLC');
    assert.equal(result.fields.invoiceNumber?.value, 'INV-2026-042');
    assert.equal(result.fields.customerName?.value, 'Northwind Traders Inc.');
    assert.equal(result.fields.invoiceDate?.value, '2026-03-01');
    assert.equal(result.fields.dueDate?.value, '2026-03-31');
    assert.equal(result.fields.currency?.value, 'USD');
    assert.equal(result.fields.subtotal?.value, 1050);
    assert.equal(result.fields.taxAmount?.value, 105);
    assert.equal(result.fields.totalAmount?.value, 1155);

    assert.equal(result.lineItems.length, 2);
    assert.deepEqual(
      {
        description: result.lineItems[0].description,
        quantity: result.lineItems[0].quantity,
        unitPrice: result.lineItems[0].unitPrice,
        total: result.lineItems[0].total,
      },
      {
        description: 'Enterprise OCR API',
        quantity: 2,
        unitPrice: 400,
        total: 800,
      },
    );

    assert.ok(result.overallConfidence > 0.8);
    assert.deepEqual(result.extractedBy, {
      mode: 'local-heuristic',
      actor: 'heuristic',
    });
    assert.equal(result.warnings.length, 0);
  });

  it('extracts fields from receipt, purchase order, and contact text', async () => {
    const receiptText = `Blue Bottle Coffee
Receipt #R-8812
Date: 2026-04-10
Payment Method: Visa **** 4242
2x Cappuccino @ $5.50 = $11.00
Tax: $0.99
Total: $11.99
Thank you for your business!`;

    const receipt = await provider.structureDocument({
      ocrResult: makeOcrResult(receiptText),
    });
    assert.equal(receipt.documentType, 'receipt');
    assert.equal(receipt.fields.merchantName?.value, 'Blue Bottle Coffee');
    assert.equal(receipt.fields.receiptNumber?.value, 'R-8812');
    assert.equal(receipt.fields.transactionDate?.value, '2026-04-10');
    assert.equal(receipt.fields.paymentMethod?.value, 'Visa **** 4242');
    assert.equal(receipt.fields.currency?.value, 'USD');
    assert.equal(receipt.fields.taxAmount?.value, 0.99);
    assert.equal(receipt.fields.totalAmount?.value, 11.99);
    assert.equal(receipt.lineItems.length, 1);
    assert.equal(receipt.lineItems[0].description, 'Cappuccino');
    assert.equal(receipt.lineItems[0].quantity, 2);

    const poText = `PURCHASE ORDER
PO Number: PO-9901
Buyer: Contoso Manufacturing
Vendor: Globex Hardware EUR
Order Date: 2026-05-01
Delivery Date: 2026-05-15
Industrial Sensor   5   €120.00   €600.00
Total: €600.00`;

    const po = await provider.structureDocument({
      ocrResult: makeOcrResult(poText),
    });
    assert.equal(po.documentType, 'purchase_order');
    assert.equal(po.fields.poNumber?.value, 'PO-9901');
    assert.equal(po.fields.buyerName?.value, 'Contoso Manufacturing');
    assert.equal(po.fields.vendorName?.value, 'Globex Hardware EUR');
    assert.equal(po.fields.orderDate?.value, '2026-05-01');
    assert.equal(po.fields.deliveryDate?.value, '2026-05-15');
    assert.equal(po.fields.currency?.value, 'EUR');
    assert.equal(po.fields.totalAmount?.value, 600);
    assert.equal(po.lineItems.length, 1);
    assert.equal(po.lineItems[0].description, 'Industrial Sensor');

    const contactText = `Jane Doe
Job Title: VP of Engineering
Company: Stark Labs
Email: jane.doe@starklabs.io
Phone: +1 (415) 555-0199`;

    const contact = await provider.structureDocument({
      ocrResult: makeOcrResult(contactText),
    });
    assert.equal(contact.documentType, 'contact');
    assert.equal(contact.fields.fullName?.value, 'Jane Doe');
    assert.equal(contact.fields.jobTitle?.value, 'VP of Engineering');
    assert.equal(contact.fields.company?.value, 'Stark Labs');
    assert.equal(contact.fields.email?.value, 'jane.doe@starklabs.io');
    assert.equal(contact.fields.phone?.value, '+1 (415) 555-0199');
  });

  it('emits only schema-aligned field names across all document types (LSP)', async () => {
    const samples: Array<{ type: DocumentType; text: string }> = [
      {
        type: 'invoice',
        text: `INVOICE
Vendor: Acme Corp
Invoice Number: INV-101
Bill To: Beta LLC
Invoice Date: 2026-03-01
Due Date: 2026-03-31
Payment Terms: Net 30
Subtotal: $100.00
Tax: $10.00
Total: $110.00`,
      },
      {
        type: 'receipt',
        text: `Corner Cafe
Receipt #R-500
Transaction Date: 2026-04-12
Payment Method: Visa
Subtotal: $10.00
Tax: $0.80
Tip: $2.00
Total: $12.80
Thank you for your business!`,
      },
      {
        type: 'purchase_order',
        text: `PURCHASE ORDER
PO Number: PO-777
Buyer: Contoso
Vendor: Fabrikam
Order Date: 2026-05-01
Expected Delivery: 2026-05-10
Ship To: 123 Warehouse Way
Subtotal: $500.00
Tax: $50.00
Total: $550.00`,
      },
      {
        type: 'contact',
        text: `Alex Rivera
Job Title: Staff Engineer
Company: Orbit Labs
Email: alex@orbitlabs.dev
Phone: +1 555-010-2000
Website: https://orbitlabs.dev
Address: 500 Market St, San Francisco, CA`,
      },
      {
        type: 'generic',
        text: `Quarterly Architecture Memo
Date: 2026-06-01
From: Platform Team
To: Engineering
Reference: MEMO-2026-Q2
Summary of platform reliability milestones.`,
      },
    ];

    for (const sample of samples) {
      const result = await provider.structureDocument({
        ocrResult: makeOcrResult(sample.text),
      });
      assert.equal(result.documentType, sample.type);

      const schema = getDocumentJsonSchema(sample.type) as {
        properties: { fields: { properties: Record<string, unknown> } };
      };
      const allowedFields = new Set(Object.keys(schema.properties.fields.properties));

      for (const fieldName of Object.keys(result.fields)) {
        assert.ok(
          allowedFields.has(fieldName),
          `Field "${fieldName}" emitted for "${sample.type}" is not in getDocumentJsonSchema("${sample.type}")`,
        );
      }
      assert.ok(Object.keys(result.fields).length > 0);
      assert.equal(result.warnings.length, 0);
    }
  });
});

describe('OpenAICompatibleAIProvider', () => {
  it('parses markdown-fenced JSON response using mocked fetchImpl and validates with Zod', async () => {
    let capturedUrl = '';
    let capturedAuth = '';
    let capturedBody: Record<string, unknown> = {};

    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      const headers = init?.headers as Record<string, string>;
      capturedAuth = headers.Authorization;
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;

      const fencedJson = [
        'Here is the extracted document:',
        '```json',
        JSON.stringify({
          documentType: 'invoice',
          fields: {
            vendorName: { value: 'Acme Corp', confidence: 0.96, sourceText: 'Acme Corp' },
            invoiceNumber: { value: 'INV-100', confidence: 0.98 },
            totalAmount: { value: 250, confidence: 0.95 },
          },
          lineItems: [
            { description: 'Consulting', quantity: 2, unitPrice: 125, total: 250, confidence: 0.94 },
          ],
          overallConfidence: 0.96,
          warnings: [],
        }),
        '```',
      ].join('\n');

      return new Response(
        JSON.stringify({
          choices: [{ message: { content: fencedJson } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const provider = new OpenAICompatibleAIProvider({ fetchImpl: mockFetch });
    const result = await provider.structureDocument(
      {
        ocrResult: makeOcrResult('Acme Corp\nInvoice #INV-100\nTotal: $250.00'),
        documentTypeHint: 'invoice',
        filename: 'inv100.pdf',
      },
      {
        baseUrl: 'https://openrouter.ai/api/v1/',
        apiKey: 'sk-test-1234',
        model: 'openai/gpt-4o-mini',
      },
    );

    assert.equal(capturedUrl, 'https://openrouter.ai/api/v1/chat/completions');
    assert.equal(capturedAuth, 'Bearer sk-test-1234');
    assert.equal(capturedBody.model, 'openai/gpt-4o-mini');
    assert.equal(result.documentType, 'invoice');
    assert.equal(result.fields.vendorName?.value, 'Acme Corp');
    assert.equal(result.lineItems.length, 1);
    assert.deepEqual(result.extractedBy, {
      mode: 'api',
      actor: 'openai/gpt-4o-mini',
    });
  });

  it('errors cleanly on invalid JSON response or missing API key', async () => {
    const unconfigured = new OpenAICompatibleAIProvider();
    await assert.rejects(
      () => unconfigured.structureDocument({ ocrResult: makeOcrResult('test') }, { apiKey: '' }),
      /API key is not configured/i,
    );

    const badJsonProvider = new OpenAICompatibleAIProvider({
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ choices: [{ message: { content: 'not valid json at all' } }] }),
          { status: 200 },
        ),
    });

    await assert.rejects(
      () =>
        badJsonProvider.structureDocument(
          { ocrResult: makeOcrResult('test') },
          { apiKey: 'sk-test' },
        ),
      /No JSON object found/i,
    );

    assert.throws(
      () => extractAndValidateJson('```json\n{ "documentType": "invalid" }\n```'),
      /failed ExtractedDocument validation/i,
    );
  });
});

describe('healthCheck() and registry registration', () => {
  it('reports expected healthCheck() for both providers and registers defaults', async () => {
    const heuristic = new HeuristicRuleAIProvider();
    const api = new OpenAICompatibleAIProvider();

    const hHealth = await heuristic.healthCheck();
    assert.equal(hHealth.ok, true);
    assert.match(hHealth.details ?? '', /ready/i);

    const apiMissingKey = await api.healthCheck({ apiKey: '' });
    assert.equal(apiMissingKey.ok, false);
    assert.equal(apiMissingKey.details, 'API key not configured');

    const apiConfigured = await api.healthCheck({
      apiKey: 'sk-valid',
      model: 'gpt-4o-mini',
      baseUrl: 'https://api.openai.com/v1',
    });
    assert.equal(apiConfigured.ok, true);
    assert.match(apiConfigured.details ?? '', /gpt-4o-mini/);

    const registry = new PluginRegistry();
    registerDefaultAIProviders(registry);
    assert.ok(registry.getAI('heuristic'));
    assert.ok(registry.getAI('openai-compatible'));
  });
});
