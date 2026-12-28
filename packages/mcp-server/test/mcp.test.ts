import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpEngineRuntime, createOcrMcpServer } from '../src/index.js';

function parseToolJson(result: {
  content: Array<{ type: string; text?: string }>;
  isError?: boolean;
}): Record<string, unknown> {
  assert.notEqual(result.isError, true, `Unexpected tool error: ${JSON.stringify(result)}`);
  const textPart = result.content.find((c) => c.type === 'text');
  assert.ok(textPart && typeof textPart.text === 'string', 'Expected text content in tool result');
  return JSON.parse(textPart.text) as Record<string, unknown>;
}

function parseToolError(result: {
  content: Array<{ type: string; text?: string }>;
  isError?: boolean;
}): string {
  assert.equal(result.isError, true, `Expected tool error, got: ${JSON.stringify(result)}`);
  const textPart = result.content.find((c) => c.type === 'text');
  assert.ok(textPart && typeof textPart.text === 'string', 'Expected text content in error result');
  const parsed = JSON.parse(textPart.text) as { error?: string };
  assert.equal(typeof parsed.error, 'string', 'Expected error message string');
  return parsed.error as string;
}

const SAMPLE_INVOICE_TEXT = [
  'ACME INDUSTRIAL SUPPLIES LLC',
  'INVOICE # INV-2026-0419',
  'Invoice Date: 2026-04-19',
  'Due Date: 2026-05-19',
  'Bill To: Globex Corporation',
  'Currency: USD',
  '',
  'Description                  Qty    Unit Price    Total',
  'Precision Widget A           2      $150.00       $300.00',
  'Calibration Service          1      $200.00       $200.00',
  '',
  'Subtotal: $500.00',
  'Tax: $40.00',
  'Total: $540.00',
  'Payment Terms: Net 30',
].join('\n');

describe('@ocr-mvp/mcp-server integration', () => {
  let tmpDir: string;
  let allowedSamplesDir: string;
  let siblingEvilDir: string;
  let sampleInvoicePath: string;
  let runtime: ReturnType<typeof createMcpEngineRuntime>;
  let client: Client;
  let server: ReturnType<typeof createOcrMcpServer>;
  let ingestedJobId = '';

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ocr-mvp-mcp-test-'));
    allowedSamplesDir = path.join(tmpDir, 'samples');
    siblingEvilDir = path.join(tmpDir, 'samples-evil');
    await fs.mkdir(allowedSamplesDir, { recursive: true });
    await fs.mkdir(siblingEvilDir, { recursive: true });

    sampleInvoicePath = path.join(allowedSamplesDir, 'sample-invoice.txt');
    await fs.writeFile(sampleInvoicePath, SAMPLE_INVOICE_TEXT, 'utf8');
    await fs.writeFile(
      path.join(siblingEvilDir, 'prefix-attack.txt'),
      'should not be readable',
      'utf8',
    );
    await fs.writeFile(
      path.join(allowedSamplesDir, 'secrets.json'),
      JSON.stringify({ secret: 'top-secret' }),
      'utf8',
    );
    await fs.writeFile(path.join(allowedSamplesDir, 'empty.txt'), '', 'utf8');

    runtime = createMcpEngineRuntime({
      dbPath: path.join(tmpDir, 'test.sqlite'),
      uploadsDir: path.join(tmpDir, 'uploads'),
      samplesDir: allowedSamplesDir,
      useWorker: false,
    });

    server = createOcrMcpServer(runtime.engine, runtime.registry, {
      uploadsDir: runtime.uploadsDir,
      samplesDir: allowedSamplesDir,
      allowedDirs: [runtime.uploadsDir, allowedSamplesDir],
    });
    client = new Client({ name: 'mcp-test-client', version: '0.1.0' });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);
  });

  after(async () => {
    await client.close();
    await server.close();
    await runtime.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('exposes exactly the 5 focused MCP tools', async () => {
    const { tools } = await client.listTools();
    const toolNames = tools.map((t) => t.name).sort();
    assert.deepEqual(toolNames, [
      'extract_fields',
      'get_job_status',
      'ingest_document',
      'ocr_document',
      'push_to_crm',
    ]);
  });

  it('ingests a sample invoice with autoOcr + waitForOcr and reaches ocr_completed', async () => {
    const raw = await client.callTool({
      name: 'ingest_document',
      arguments: {
        filePath: sampleInvoicePath,
        autoOcr: true,
        waitForOcr: true,
      },
    });

    const data = parseToolJson(raw as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    assert.equal(data.status, 'ocr_completed');
    assert.equal(data.filename, 'sample-invoice.txt');
    assert.equal(data.mimeType, 'text/plain');
    assert.equal(typeof data.jobId, 'string');
    assert.equal(typeof data.markdownPreview, 'string');
    assert.ok((data.markdownPreview as string).includes('INV-2026-0419'));

    ingestedJobId = data.jobId as string;

    // Verify the ingested file was copied into uploadsDir under a safe generated filename
    const storedJob = await runtime.engine.getDocument(ingestedJobId);
    assert.ok(storedJob, 'Expected stored job in repository');
    const relToUploads = path.relative(runtime.uploadsDir, storedJob.filePath);
    assert.ok(
      relToUploads !== '' && !relToUploads.startsWith('..') && !path.isAbsolute(relToUploads),
      `Expected stored filePath (${storedJob.filePath}) to be inside uploadsDir (${runtime.uploadsDir})`,
    );
    assert.notEqual(
      path.resolve(storedJob.filePath),
      path.resolve(sampleInvoicePath),
      'Expected file to be copied into uploadsDir rather than referencing source path directly',
    );
    const copiedStat = await fs.stat(storedJob.filePath);
    assert.ok(copiedStat.isFile() && copiedStat.size > 0);
  });

  it('reads ocr://jobs/{jobId}/markdown and ocr://schemas/invoice resources', async () => {
    const markdownRes = await client.readResource({
      uri: `ocr://jobs/${ingestedJobId}/markdown`,
    });
    assert.equal(markdownRes.contents.length, 1);
    const mdContent = markdownRes.contents[0];
    assert.equal(mdContent.mimeType, 'text/markdown');
    assert.ok('text' in mdContent && mdContent.text.includes('ACME INDUSTRIAL SUPPLIES'));

    const schemaRes = await client.readResource({
      uri: 'ocr://schemas/invoice',
    });
    assert.equal(schemaRes.contents.length, 1);
    const schemaContent = schemaRes.contents[0];
    assert.equal(schemaContent.mimeType, 'application/json');
    assert.ok('text' in schemaContent);
    const parsedSchema = JSON.parse(schemaContent.text) as Record<string, unknown>;
    assert.equal(parsedSchema.title, 'ExtractedDocument (invoice)');
  });

  it('extracts fields in MCP Harness Mode with reviewDecision=approve', async () => {
    const raw = await client.callTool({
      name: 'extract_fields',
      arguments: {
        jobId: ingestedJobId,
        reviewDecision: 'approve',
        structuredData: {
          documentType: 'invoice',
          overallConfidence: 0.97,
          fields: {
            vendorName: { value: 'ACME INDUSTRIAL SUPPLIES LLC', confidence: 0.99 },
            invoiceNumber: { value: 'INV-2026-0419', confidence: 0.99 },
            invoiceDate: { value: '2026-04-19', confidence: 0.96 },
            dueDate: { value: '2026-05-19', confidence: 0.95 },
            customerName: { value: 'Globex Corporation', confidence: 0.96 },
            currency: { value: 'USD', confidence: 0.99 },
            subtotal: { value: 500, confidence: 0.98 },
            taxAmount: { value: 40, confidence: 0.98 },
            totalAmount: { value: 540, confidence: 0.99 },
          },
          lineItems: [
            { description: 'Precision Widget A', quantity: 2, unitPrice: 150, total: 300 },
            { description: 'Calibration Service', quantity: 1, unitPrice: 200, total: 200 },
          ],
          warnings: [],
          // extractedBy intentionally omitted to verify MCP server defaults it cleanly
        },
      },
    });

    const data = parseToolJson(raw as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    assert.equal(data.jobId, ingestedJobId);
    assert.equal(data.status, 'approved');
    assert.equal(data.overallConfidence, 0.97);
    const extractedDoc = data.extractedDoc as {
      extractedBy: { mode: string; actor: string };
      documentType: string;
    };
    assert.equal(extractedDoc.documentType, 'invoice');
    assert.equal(extractedDoc.extractedBy.mode, 'mcp_harness');
    assert.equal(extractedDoc.extractedBy.actor, 'mcp-client');
  });

  it('supports push_to_crm dryRun preview and live push to mock-erp', async () => {
    const dryRaw = await client.callTool({
      name: 'push_to_crm',
      arguments: {
        jobId: ingestedJobId,
        targetEntity: 'invoice',
        integrationId: 'mock-erp',
        dryRun: true,
      },
    });

    const dryData = parseToolJson(dryRaw as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    assert.equal(dryData.dryRun, true);
    assert.equal(dryData.integrationId, 'mock-erp');
    assert.equal(dryData.targetEntity, 'invoice');
    assert.ok(dryData.payload && typeof dryData.payload === 'object');

    // Verify dryRun did not mutate status away from approved
    const midStatusRaw = await client.callTool({
      name: 'get_job_status',
      arguments: { jobId: ingestedJobId },
    });
    const midStatus = parseToolJson(midStatusRaw as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    assert.equal(midStatus.status, 'approved');

    // Live push
    const liveRaw = await client.callTool({
      name: 'push_to_crm',
      arguments: {
        jobId: ingestedJobId,
        targetEntity: 'invoice',
        integrationId: 'mock-erp',
        dryRun: false,
      },
    });

    const liveData = parseToolJson(liveRaw as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    assert.equal(liveData.jobId, ingestedJobId);
    assert.equal(liveData.status, 'synced');
    const receipt = liveData.receipt as { externalId?: string; status: string };
    assert.equal(receipt.status, 'synced');
    assert.ok(typeof receipt.externalId === 'string' && receipt.externalId.length > 0);
  });

  it('returns detailed job info and list mode with plugin summary via get_job_status', async () => {
    const singleRaw = await client.callTool({
      name: 'get_job_status',
      arguments: { jobId: ingestedJobId, includeOcrBlocks: true },
    });
    const single = parseToolJson(singleRaw as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    assert.equal(single.jobId, ingestedJobId);
    assert.equal(single.status, 'synced');
    assert.ok(typeof single.ocrMarkdown === 'string');
    assert.ok(Array.isArray(single.ocrPages));
    assert.ok(Array.isArray(single.auditEvents) && single.auditEvents.length >= 4);

    const listRaw = await client.callTool({
      name: 'get_job_status',
      arguments: { limit: 10 },
    });
    const list = parseToolJson(listRaw as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    assert.ok(Array.isArray(list.jobs) && list.jobs.length >= 1);
    assert.ok(list.systemStatus && typeof list.systemStatus === 'object');
    const registered = list.registeredPlugins as {
      ocr: string[];
      ai: string[];
      integrations: string[];
    };
    assert.ok(registered.ocr.includes('mock-ocr'));
    assert.ok(registered.ai.includes('heuristic'));
    assert.ok(registered.integrations.includes('mock-erp'));

    const ocrCatalog = list.ocrCatalog as Array<{
      id: string;
      name: string;
      capabilities: string[];
      supportedMimeTypes: string[];
      healthy: boolean;
      details: string;
    }>;
    assert.ok(Array.isArray(ocrCatalog), 'Expected ocrCatalog array in list mode');
    const catalogIds = ocrCatalog.map((entry) => entry.id);
    for (const expectedId of ['pdf-text', 'mock-ocr', 'vlm-ocr', 'tesseract', 'mcp-harness']) {
      assert.ok(
        catalogIds.includes(expectedId),
        `Expected ocrCatalog to include "${expectedId}", got: ${catalogIds.join(', ')}`,
      );
    }
    const harnessEntry = ocrCatalog.find((entry) => entry.id === 'mcp-harness');
    assert.ok(harnessEntry);
    assert.equal(harnessEntry.healthy, true);
    assert.ok(harnessEntry.capabilities.includes('vlm'));
  });

  it('extracts fields in Heuristic Fallback Mode when structuredData is omitted', async () => {
    const ingestRaw = await client.callTool({
      name: 'ingest_document',
      arguments: {
        filename: 'heuristic-invoice.txt',
        base64Content: Buffer.from(SAMPLE_INVOICE_TEXT, 'utf8').toString('base64'),
        autoOcr: true,
        waitForOcr: true,
      },
    });
    const ingested = parseToolJson(ingestRaw as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    assert.equal(ingested.status, 'ocr_completed');

    const extractRaw = await client.callTool({
      name: 'extract_fields',
      arguments: {
        jobId: ingested.jobId as string,
        documentTypeHint: 'invoice',
      },
    });
    const extracted = parseToolJson(extractRaw as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    assert.equal(extracted.jobId, ingested.jobId);
    assert.ok(extracted.status === 'pending_review' || extracted.status === 'approved');
    const doc = extracted.extractedDoc as {
      documentType: string;
      extractedBy: { mode: string };
      fields: Record<string, { value: unknown }>;
    };
    assert.equal(doc.documentType, 'invoice');
    assert.equal(doc.extractedBy.mode, 'local-heuristic');
    assert.ok(doc.fields.invoiceNumber || doc.fields.totalAmount);
  });

  it('rejects arbitrary local file reads outside allowedDirs and disallowed extensions', async () => {
    // 1. package.json at project root (outside allowedDirs and disallowed .json extension)
    const packageJsonPath = path.join(runtime.projectRoot, 'package.json');
    const pkgRaw = await client.callTool({
      name: 'ingest_document',
      arguments: {
        filePath: packageJsonPath,
        autoOcr: false,
      },
    });
    const pkgErr = parseToolError(pkgRaw as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    assert.match(pkgErr, /access denied|outside|disallowed/i);

    // 2. Prefix-attack sibling directory (samples-evil vs samples)
    const siblingRaw = await client.callTool({
      name: 'ingest_document',
      arguments: {
        filePath: path.join(siblingEvilDir, 'prefix-attack.txt'),
        autoOcr: false,
      },
    });
    const siblingErr = parseToolError(siblingRaw as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    assert.match(siblingErr, /access denied|outside/i);

    // 3. Disallowed extension (.json) even inside allowedDirs
    const jsonInAllowedRaw = await client.callTool({
      name: 'ingest_document',
      arguments: {
        filePath: path.join(allowedSamplesDir, 'secrets.json'),
        autoOcr: false,
      },
    });
    const jsonErr = parseToolError(jsonInAllowedRaw as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    assert.match(jsonErr, /disallowed file extension/i);

    // 4. Empty (0-byte) file inside allowedDirs
    const emptyRaw = await client.callTool({
      name: 'ingest_document',
      arguments: {
        filePath: path.join(allowedSamplesDir, 'empty.txt'),
        autoOcr: false,
      },
    });
    const emptyErr = parseToolError(emptyRaw as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    assert.match(emptyErr, /empty|0-byte/i);
  });

  it('rejects HTML/SVG base64 uploads and dangerous MIME types', async () => {
    const htmlRaw = await client.callTool({
      name: 'ingest_document',
      arguments: {
        filename: 'xss.html',
        base64Content: Buffer.from('<script>alert(1)</script>', 'utf8').toString('base64'),
        autoOcr: false,
      },
    });
    const htmlErr = parseToolError(htmlRaw as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    assert.match(htmlErr, /disallowed file extension/i);

    const svgRaw = await client.callTool({
      name: 'ingest_document',
      arguments: {
        filename: 'vector.svg',
        base64Content: Buffer.from('<svg onload="alert(1)"></svg>', 'utf8').toString('base64'),
        autoOcr: false,
      },
    });
    const svgErr = parseToolError(svgRaw as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    assert.match(svgErr, /disallowed file extension/i);

    // Allowed extension but dangerous MIME type
    const mimeSpoofRaw = await client.callTool({
      name: 'ingest_document',
      arguments: {
        filename: 'spoof.txt',
        mimeType: 'text/html; charset=utf-8',
        base64Content: Buffer.from('<html><body>hi</body></html>', 'utf8').toString('base64'),
        autoOcr: false,
      },
    });
    const mimeErr = parseToolError(mimeSpoofRaw as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    assert.match(mimeErr, /disallowed mime type/i);
  });

  it('returns isError=true for extract_fields with an unknown aiProviderId', async () => {
    const raw = await client.callTool({
      name: 'extract_fields',
      arguments: {
        jobId: ingestedJobId,
        aiProviderId: 'nonexistent-ai-provider',
      },
    });
    const errMsg = parseToolError(raw as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    assert.match(errMsg, /nonexistent-ai-provider/i);
    assert.match(errMsg, /not found/i);
  });

  it('keeps job status approved when push_to_crm hits hubspot default dry_run', async () => {
    // Ingest and approve a fresh invoice so it starts at status='approved'
    const ingestRaw = await client.callTool({
      name: 'ingest_document',
      arguments: {
        filename: 'hubspot-dryrun-invoice.txt',
        base64Content: Buffer.from(SAMPLE_INVOICE_TEXT, 'utf8').toString('base64'),
        autoOcr: true,
        waitForOcr: true,
      },
    });
    const ingested = parseToolJson(ingestRaw as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    const hubspotJobId = ingested.jobId as string;

    const extractRaw = await client.callTool({
      name: 'extract_fields',
      arguments: {
        jobId: hubspotJobId,
        documentTypeHint: 'invoice',
        reviewDecision: 'approve',
      },
    });
    const extracted = parseToolJson(extractRaw as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    assert.equal(extracted.status, 'approved');

    // Push to hubspot (default config has dryRun: true)
    const pushRaw = await client.callTool({
      name: 'push_to_crm',
      arguments: {
        jobId: hubspotJobId,
        targetEntity: 'deal',
        integrationId: 'hubspot',
        dryRun: false,
      },
    });
    const pushData = parseToolJson(pushRaw as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    assert.equal(pushData.jobId, hubspotJobId);
    assert.equal(pushData.status, 'approved');
    const receipt = pushData.receipt as { status: string; integrationId: string };
    assert.equal(receipt.integrationId, 'hubspot');
    assert.equal(receipt.status, 'dry_run');

    // Double-check persisted job status remains approved
    const statusRaw = await client.callTool({
      name: 'get_job_status',
      arguments: { jobId: hubspotJobId },
    });
    const statusData = parseToolJson(statusRaw as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    assert.equal(statusData.status, 'approved');
  });

  it('supports full MCP Harness-as-OCR loop: ingest PNG -> inline image -> submit markdown -> extract -> push', async () => {
    // Minimal valid 1x1 PNG
    const pngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const pngBytes = Buffer.from(pngBase64, 'base64');

    const ingestRaw = (await client.callTool({
      name: 'ingest_document',
      arguments: {
        filename: 'scanned-invoice.png',
        base64Content: pngBase64,
        ocrMode: 'mcp_harness',
      },
    })) as {
      content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
      isError?: boolean;
    };

    const ingested = parseToolJson(ingestRaw);
    assert.equal(ingested.status, 'uploaded');
    assert.equal(ingested.ocrMode, 'mcp_harness');
    assert.equal(ingested.mimeType, 'image/png');
    const inspection = ingested.documentInspection as {
      category: string;
      needsVisualOcr: boolean;
      recommendedStrategy: string;
    };
    assert.equal(inspection.category, 'image');
    assert.equal(inspection.needsVisualOcr, true);
    assert.equal(inspection.recommendedStrategy, 'mcp-harness');

    const imageBlock = ingestRaw.content.find((c) => c.type === 'image');
    assert.ok(imageBlock, 'Expected inline MCP image content block on mcp_harness ingest');
    assert.equal(imageBlock.mimeType, 'image/png');
    assert.equal(imageBlock.data, pngBase64);

    const harnessJobId = ingested.jobId as string;
    assert.equal(ingested.resourceUri, `ocr://jobs/${harnessJobId}/file`);

    // Verify Resource #3: ocr://jobs/{jobId}/file returns exact base64 blob
    const fileRes = await client.readResource({
      uri: `ocr://jobs/${harnessJobId}/file`,
    });
    assert.equal(fileRes.contents.length, 1);
    const fileContent = fileRes.contents[0];
    assert.equal(fileContent.mimeType, 'image/png');
    assert.ok('blob' in fileContent && typeof fileContent.blob === 'string');
    assert.deepEqual(Buffer.from(fileContent.blob, 'base64'), pngBytes);

    // Fetch existing job for harness OCR via ocr_document({ returnDocumentForHarness: true })
    const fetchRaw = (await client.callTool({
      name: 'ocr_document',
      arguments: {
        jobId: harnessJobId,
        returnDocumentForHarness: true,
      },
    })) as {
      content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
      isError?: boolean;
    };
    const fetched = parseToolJson(fetchRaw);
    assert.equal(fetched.jobId, harnessJobId);
    assert.equal(fetched.resourceUri, `ocr://jobs/${harnessJobId}/file`);
    assert.ok(Array.isArray(fetched.availableOcrProviders));
    const providerIds = (fetched.availableOcrProviders as Array<{ id: string }>).map((p) => p.id);
    assert.ok(providerIds.includes('mcp-harness'));
    assert.ok(providerIds.includes('mock-ocr'));
    const fetchedImage = fetchRaw.content.find((c) => c.type === 'image');
    assert.ok(fetchedImage, 'Expected inline image block from ocr_document(returnDocumentForHarness=true)');
    assert.equal(fetchedImage.data, pngBase64);

    // Verify get_job_status({ jobId, includeImage: true }) also returns inline image & inspection
    const statusWithImgRaw = (await client.callTool({
      name: 'get_job_status',
      arguments: { jobId: harnessJobId, includeImage: true },
    })) as {
      content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
      isError?: boolean;
    };
    const statusWithImg = parseToolJson(statusWithImgRaw);
    assert.equal(statusWithImg.fileResourceUri, `ocr://jobs/${harnessJobId}/file`);
    assert.ok(statusWithImg.documentInspection);
    assert.ok(statusWithImgRaw.content.some((c) => c.type === 'image' && c.data === pngBase64));

    // Submit OCR markdown produced by the MCP harness
    const harnessMarkdown = [
      '# Invoice INV-HARNESS-9001',
      '',
      'Vendor: Vision AI Supplies Inc.',
      'Invoice Date: 2026-05-01',
      'Total: $1,250.00 USD',
    ].join('\n');

    const submitRaw = await client.callTool({
      name: 'ocr_document',
      arguments: {
        jobId: harnessJobId,
        markdown: harnessMarkdown,
        averageConfidence: 0.98,
      },
    });
    const submitted = parseToolJson(submitRaw as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    assert.equal(submitted.jobId, harnessJobId);
    assert.equal(submitted.status, 'ocr_completed');
    assert.equal(submitted.ocrProviderId, 'mcp-harness');
    assert.ok((submitted.markdownPreview as string).includes('INV-HARNESS-9001'));

    // Read ocr://jobs/{jobId}/markdown
    const mdRes = await client.readResource({
      uri: `ocr://jobs/${harnessJobId}/markdown`,
    });
    assert.equal(mdRes.contents.length, 1);
    assert.ok('text' in mdRes.contents[0] && mdRes.contents[0].text.includes('INV-HARNESS-9001'));

    // Extract fields and approve
    const extractRaw = await client.callTool({
      name: 'extract_fields',
      arguments: {
        jobId: harnessJobId,
        reviewDecision: 'approve',
        structuredData: {
          documentType: 'invoice',
          overallConfidence: 0.98,
          fields: {
            vendorName: { value: 'Vision AI Supplies Inc.', confidence: 0.99 },
            invoiceNumber: { value: 'INV-HARNESS-9001', confidence: 0.99 },
            totalAmount: { value: 1250, confidence: 0.98 },
            currency: { value: 'USD', confidence: 0.99 },
          },
          lineItems: [],
          warnings: [],
        },
      },
    });
    const extracted = parseToolJson(extractRaw as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    assert.equal(extracted.status, 'approved');

    // Push to mock-erp
    const pushRaw = await client.callTool({
      name: 'push_to_crm',
      arguments: {
        jobId: harnessJobId,
        targetEntity: 'invoice',
        integrationId: 'mock-erp',
      },
    });
    const pushed = parseToolJson(pushRaw as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    assert.equal(pushed.status, 'synced');
  });

  it('allows agent to explicitly select a server OCR provider via ocr_document', async () => {
    const pngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

    const ingestRaw = await client.callTool({
      name: 'ingest_document',
      arguments: {
        filename: 'server-ocr-test.png',
        base64Content: pngBase64,
        autoOcr: false,
      },
    });
    const ingested = parseToolJson(ingestRaw as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    assert.equal(ingested.status, 'uploaded');

    const ocrRaw = await client.callTool({
      name: 'ocr_document',
      arguments: {
        jobId: ingested.jobId as string,
        ocrProviderId: 'mock-ocr',
        waitForOcr: true,
      },
    });
    const ocrResult = parseToolJson(ocrRaw as { content: Array<{ type: string; text?: string }>; isError?: boolean });
    assert.equal(ocrResult.jobId, ingested.jobId);
    assert.equal(ocrResult.status, 'ocr_completed');
    assert.equal(ocrResult.ocrProviderId, 'mock-ocr');
    assert.equal(typeof ocrResult.markdownPreview, 'string');
    assert.ok((ocrResult.markdownPreview as string).length > 0);
    assert.ok(ocrResult.documentInspection && typeof ocrResult.documentInspection === 'object');
  });
});
