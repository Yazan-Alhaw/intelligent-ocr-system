import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import zlib from 'node:zlib';
import {
  InMemoryJobRepository,
  OCRResultSchema,
  PluginRegistry,
  WorkflowEngine,
  type DocumentJob,
} from '@ocr-mvp/core';
import {
  BUILTIN_WORKER_PROVIDER_IDS,
  MockOCRProvider,
  PdfTextOCRProvider,
  TesseractOCRProvider,
  VLMOCRProvider,
  WORKER_PROVIDER_FACTORIES,
  createWorkerOcrExecutor,
  formatPagesAsMarkdown,
  inspectDocumentForOcr,
  registerDefaultOCRProviders,
} from '../src/index.js';

/**
 * Builds a minimal, structurally valid PDF containing one or more pages.
 * Each page's content stream can optionally be FlateDecode compressed.
 */
function buildMinimalPdf(
  pageStreams: string[],
  opts: { compress?: boolean } = {},
): Buffer {
  const objects: Array<{ id: number; body: Buffer }> = [];

  // 1: Catalog, 2: Pages, 3: Font
  const pageIds: number[] = [];
  let nextId = 4;

  const pageEntries: Array<{ pageId: number; contentId: number; streamBuf: Buffer }> = [];
  for (const streamText of pageStreams) {
    const pageId = nextId++;
    const contentId = nextId++;
    pageIds.push(pageId);
    const raw = Buffer.from(streamText, 'latin1');
    const streamBuf = opts.compress ? zlib.deflateSync(raw) : raw;
    pageEntries.push({ pageId, contentId, streamBuf });
  }

  objects.push({
    id: 1,
    body: Buffer.from('<< /Type /Catalog /Pages 2 0 R >>', 'latin1'),
  });
  objects.push({
    id: 2,
    body: Buffer.from(
      `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`,
      'latin1',
    ),
  });
  objects.push({
    id: 3,
    body: Buffer.from(
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
      'latin1',
    ),
  });

  for (const entry of pageEntries) {
    objects.push({
      id: entry.pageId,
      body: Buffer.from(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${entry.contentId} 0 R >>`,
        'latin1',
      ),
    });

    const filterClause = opts.compress ? '/Filter /FlateDecode ' : '';
    const dict = `<< ${filterClause}/Length ${entry.streamBuf.length} >>\nstream\n`;
    objects.push({
      id: entry.contentId,
      body: Buffer.concat([
        Buffer.from(dict, 'latin1'),
        entry.streamBuf,
        Buffer.from('\nendstream', 'latin1'),
      ]),
    });
  }

  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n', 'latin1')];
  const offsets: number[] = [0];
  let currentOffset = parts[0].length;

  for (const obj of objects) {
    offsets[obj.id] = currentOffset;
    const header = Buffer.from(`${obj.id} 0 obj\n`, 'latin1');
    const footer = Buffer.from('\nendobj\n', 'latin1');
    parts.push(header, obj.body, footer);
    currentOffset += header.length + obj.body.length + footer.length;
  }

  const xrefOffset = currentOffset;
  const maxId = objects.length;
  let xref = `xref\n0 ${maxId + 1}\n0000000000 65535 f \n`;
  for (let id = 1; id <= maxId; id++) {
    xref += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${maxId + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  parts.push(Buffer.from(xref + trailer, 'latin1'));

  return Buffer.concat(parts);
}

/**
 * Builds a minimal PNG buffer containing a custom tEXt metadata chunk.
 */
function buildPngWithTextChunk(keyword: string, text: string): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  const makeChunk = (type: string, data: Buffer): Buffer => {
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4); // CRC not validated by text metadata reader
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  };

  // Minimal 1x1 IHDR
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(1, 0); // width
  ihdrData.writeUInt32BE(1, 4); // height
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 2; // RGB

  const textData = Buffer.concat([
    Buffer.from(keyword, 'latin1'),
    Buffer.from([0x00]),
    Buffer.from(text, 'utf8'),
  ]);

  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdrData),
    makeChunk('tEXt', textData),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

describe('packages/ocr (@ocr-mvp/ocr)', () => {
  it('PdfTextOCRProvider extracts text from uncompressed and FlateDecode compressed PDFs', async () => {
    const provider = new PdfTextOCRProvider();
    const health = await provider.healthCheck();
    assert.equal(health.ok, true);

    const page1 = [
      'BT',
      '/F1 14 Tf',
      '72 720 Td',
      '(INVOICE #INV-1001 \\(Paid\\)) Tj',
      '0 -20 Td',
      '[(Vendor: ) -200 (Acme Corp)] TJ',
      '0 -20 Td',
      '(Total: $1,250.00) Tj',
      'ET',
    ].join('\n');

    const page2 = [
      'BT',
      '/F1 12 Tf',
      '72 720 Td',
      '(Page Two Notes) Tj',
      'T*',
      '(Thank you for your business!) Tj',
      'ET',
    ].join('\n');

    // 1. Uncompressed multi-page PDF
    const uncompressedPdf = buildMinimalPdf([page1, page2], { compress: false });
    const res1 = OCRResultSchema.parse(
      await provider.extract({
        filename: 'invoice-uncompressed.pdf',
        mimeType: 'application/pdf',
        buffer: uncompressedPdf,
      }),
    );

    assert.equal(res1.providerId, 'pdf-text');
    assert.equal(res1.pages.length, 2);
    assert.match(res1.rawText, /INVOICE #INV-1001 \(Paid\)/);
    assert.match(res1.rawText, /Vendor:\s+Acme Corp/);
    assert.match(res1.rawText, /Total: \$1,250\.00/);
    assert.match(res1.rawText, /Page Two Notes/);
    assert.match(res1.rawText, /Thank you for your business!/);
    assert.match(res1.markdown, /## Page 1/);
    assert.match(res1.markdown, /## Page 2/);
    assert.ok(res1.averageConfidence >= 0.9);

    // 2. FlateDecode compressed PDF
    const compressedPdf = buildMinimalPdf([page1], { compress: true });
    const res2 = OCRResultSchema.parse(
      await provider.extract({
        filename: 'invoice-compressed.pdf',
        mimeType: 'application/pdf',
        buffer: compressedPdf,
      }),
    );

    assert.equal(res2.providerId, 'pdf-text');
    assert.equal(res2.pages.length, 1);
    assert.match(res2.rawText, /INVOICE #INV-1001 \(Paid\)/);
    assert.match(res2.rawText, /Total: \$1,250\.00/);
  });

  it('MockOCRProvider extracts text from plain text, PNG tEXt chunks, and sample filenames', async () => {
    const provider = new MockOCRProvider();
    const health = await provider.healthCheck();
    assert.equal(health.ok, true);

    // 1. Plain text
    const plainRes = OCRResultSchema.parse(
      await provider.extract({
        filename: 'notes.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('Quarterly Report\nRevenue: $50,000\n', 'utf8'),
      }),
    );
    assert.match(plainRes.rawText, /Quarterly Report/);
    assert.match(plainRes.rawText, /Revenue: \$50,000/);
    assert.equal(plainRes.metadata?.source, 'plain-text');

    // 2. PNG with tEXt metadata chunk
    const pngBuf = buildPngWithTextChunk(
      'ocr_text',
      'RECEIPT #9921\nMerchant: Solar Cafe\nTotal: 19.50',
    );
    const pngRes = OCRResultSchema.parse(
      await provider.extract({
        filename: 'scan-001.png',
        mimeType: 'image/png',
        buffer: pngBuf,
      }),
    );
    assert.match(pngRes.rawText, /RECEIPT #9921/);
    assert.match(pngRes.rawText, /Solar Cafe/);
    assert.equal(pngRes.metadata?.source, 'png-text-chunk');

    // 3. Invoice filename fixture (opaque binary)
    const invoiceRes = OCRResultSchema.parse(
      await provider.extract({
        filename: 'acme-invoice-2026.png',
        mimeType: 'image/png',
        buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]),
      }),
    );
    assert.match(invoiceRes.rawText, /INVOICE #INV-2026-0418/);
    assert.match(invoiceRes.rawText, /Total Due: 1836\.00/);
    assert.equal(invoiceRes.metadata?.source, 'filename-fixture');
    assert.ok(invoiceRes.pages[0].blocks.length > 3);
    assert.ok(invoiceRes.pages[0].blocks[0].bbox);

    // 4. Receipt filename fixture
    const receiptRes = OCRResultSchema.parse(
      await provider.extract({
        filename: 'coffee-receipt.jpg',
        mimeType: 'image/jpeg',
        buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
      }),
    );
    assert.match(receiptRes.rawText, /PAYMENT RECEIPT/);
    assert.match(receiptRes.rawText, /Blue Bottle Coffee Roasters/);
  });

  it('TesseractOCRProvider healthCheck never downloads models and extract works with injected runner', async () => {
    // Default instance without tesseract.js installed returns clean healthCheck
    const defaultProvider = new TesseractOCRProvider();
    const defaultHealth = await defaultProvider.healthCheck();
    assert.equal(typeof defaultHealth.ok, 'boolean');
    assert.ok(defaultHealth.details && defaultHealth.details.length > 0);

    // Disabled instance fails cleanly
    const disabledProvider = new TesseractOCRProvider({ disabled: true });
    const disabledHealth = await disabledProvider.healthCheck();
    assert.equal(disabledHealth.ok, false);
    await assert.rejects(
      () =>
        disabledProvider.extract({
          filename: 'doc.png',
          mimeType: 'image/png',
          buffer: Buffer.from([1, 2, 3]),
        }),
      /disabled/i,
    );

    // Injected runner instance
    let runnerCalledWithLang = '';
    const injectedProvider = new TesseractOCRProvider({
      runner: async (_image, lang) => {
        runnerCalledWithLang = lang;
        return {
          text: 'Scanned Invoice\nAmount: $420.00',
          confidence: 92, // 0..100 scale should normalize to 0.92
        };
      },
    });

    const injectedHealth = await injectedProvider.healthCheck();
    assert.equal(injectedHealth.ok, true);

    const res = OCRResultSchema.parse(
      await injectedProvider.extract(
        {
          filename: 'scan.png',
          mimeType: 'image/png',
          buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
        },
        { language: 'eng' },
      ),
    );
    assert.equal(runnerCalledWithLang, 'eng');
    assert.equal(res.providerId, 'tesseract');
    assert.equal(res.averageConfidence, 0.92);
    assert.match(res.rawText, /Amount: \$420\.00/);
    assert.match(res.markdown, /Scanned Invoice/);
  });

  it('createWorkerOcrExecutor runs OCR in a real Worker Thread without blocking the main event loop', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ocr-worker-test-'));
    const filePath = path.join(tmpDir, 'sample-invoice.png');

    try {
      const pngBuf = buildPngWithTextChunk(
        'ocr_text',
        'WORKER THREAD OCR RESULT\nInvoice #WT-77\nTotal: 550.00',
      );
      await fs.writeFile(filePath, pngBuf);

      const executor = createWorkerOcrExecutor({ timeoutMs: 15_000 });
      const provider = new MockOCRProvider();

      const fakeJob: DocumentJob = {
        id: 'job-worker-test-1',
        filename: 'sample-invoice.png',
        mimeType: 'image/png',
        filePath,
        fileSize: pngBuf.byteLength,
        sha256: 'deadbeef',
        status: 'ocr_processing',
        ocrProviderId: provider.id,
        ocrResult: null,
        aiMode: null,
        aiProviderId: null,
        extractedDoc: null,
        overallConfidence: null,
        targetIntegrationId: null,
        targetEntity: null,
        syncReceipt: null,
        errorMessage: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      let ticks = 0;
      const interval = setInterval(() => {
        ticks++;
      }, 10);

      try {
        // Run 150ms of synchronous CPU busy-work inside the Worker Thread.
        // If this ran on the main thread, `ticks` would be 0 or 1.
        const result = OCRResultSchema.parse(
          await executor(fakeJob, provider, {
            extra: { busyWorkMs: 150 },
          }),
        );

        assert.equal(result.providerId, 'mock-ocr');
        assert.match(result.rawText, /WORKER THREAD OCR RESULT/);
        assert.match(result.rawText, /Invoice #WT-77/);
        assert.ok(
          ticks >= 5,
          `Expected main-thread 10ms interval to tick at least 5 times during 150ms worker task, got ${ticks}`,
        );
      } finally {
        clearInterval(interval);
      }
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('integrates end-to-end with WorkflowEngine, InMemoryJobRepository, and createWorkerOcrExecutor', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ocr-engine-test-'));

    try {
      const repo = new InMemoryJobRepository();
      const registry = registerDefaultOCRProviders(new PluginRegistry());
      const engine = new WorkflowEngine({
        repo,
        registry,
        ocrExecutor: createWorkerOcrExecutor({ timeoutMs: 15_000 }),
        uploadsDir: tmpDir,
      });

      const pdfBuffer = buildMinimalPdf(
        ['BT /F1 12 Tf 72 720 Td (Purchase Order #PO-500) Tj 0 -18 Td (Amount: $999.00) Tj ET'],
        { compress: true },
      );

      const job = await engine.ingestDocument({
        filename: 'po-500.pdf',
        mimeType: 'application/pdf',
        buffer: pdfBuffer,
        autoOcr: true,
      });

      const finished = await engine.waitForJob(job.id);
      assert.ok(finished);
      assert.equal(finished.status, 'ocr_completed');
      assert.equal(finished.ocrProviderId, 'pdf-text');
      assert.ok(finished.ocrResult);
      assert.match(finished.ocrResult.rawText, /Purchase Order #PO-500/);
      assert.match(finished.ocrResult.rawText, /Amount: \$999\.00/);

      // Also verify formatPagesAsMarkdown directly
      const md = formatPagesAsMarkdown(finished.ocrResult.pages, 'PO Summary');
      assert.match(md, /^# PO Summary/);
      assert.match(md, /Purchase Order #PO-500/);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('inspectDocumentForOcr classifies text PDFs, scanned PDFs, images, and plain text', () => {
    const digitalPdf = buildMinimalPdf([
      'BT /F1 12 Tf 72 720 Td (Digital Invoice #INV-2026-01 Total $500.00) Tj ET',
    ]);
    const digitalInspection = inspectDocumentForOcr(digitalPdf, 'application/pdf', 'digital.pdf');
    assert.equal(digitalInspection.category, 'text-pdf');
    assert.equal(digitalInspection.needsVisualOcr, false);
    assert.equal(digitalInspection.hasTextLayer, true);
    assert.equal(digitalInspection.hasEmbeddedImages, false);
    assert.equal(digitalInspection.recommendedStrategy, 'pdf-text');

    const scannedPdf = Buffer.from(
      [
        '%PDF-1.4',
        '1 0 obj',
        '<< /Type /Catalog /Pages 2 0 R >>',
        'endobj',
        '2 0 obj',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        'endobj',
        '3 0 obj',
        '<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>',
        'endobj',
        '4 0 obj',
        '<< /Type /XObject /Subtype /Image /Width 100 /Height 100 /Length 4 >>',
        'stream',
        '\xff\xd8\xff\xd9',
        'endstream',
        'endobj',
        '5 0 obj',
        '<< /Length 14 >>',
        'stream',
        'q 100 0 0 100 0 0 cm /Im0 Do Q',
        'endstream',
        'endobj',
        '%%EOF',
      ].join('\n'),
      'latin1',
    );
    const scannedInspection = inspectDocumentForOcr(
      scannedPdf,
      'application/pdf; charset=binary',
      'scan.pdf',
    );
    assert.equal(scannedInspection.category, 'scanned-pdf');
    assert.equal(scannedInspection.needsVisualOcr, true);
    assert.equal(scannedInspection.hasTextLayer, false);
    assert.equal(scannedInspection.hasEmbeddedImages, true);
    assert.equal(scannedInspection.recommendedStrategy, 'mcp-harness');

    const pngInspection = inspectDocumentForOcr(
      Buffer.from([0x89, 0x50, 0x4e, 0x47]),
      'image/png',
      'receipt.png',
    );
    assert.equal(pngInspection.category, 'image');
    assert.equal(pngInspection.needsVisualOcr, true);
    assert.equal(pngInspection.hasTextLayer, false);
    assert.equal(pngInspection.hasEmbeddedImages, true);
    assert.equal(pngInspection.recommendedStrategy, 'mcp-harness');

    const textInspection = inspectDocumentForOcr(
      Buffer.from('Hello world plain text', 'utf8'),
      'text/plain; charset=utf-8',
      'notes.txt',
    );
    assert.equal(textInspection.category, 'plain-text');
    assert.equal(textInspection.needsVisualOcr, false);
    assert.equal(textInspection.hasTextLayer, true);
    assert.equal(textInspection.hasEmbeddedImages, false);
    assert.equal(textInspection.recommendedStrategy, 'direct-text');
  });

  it('PdfTextOCRProvider reports isLikelyScanned and hasEmbeddedImages metadata accurately', async () => {
    const provider = new PdfTextOCRProvider();

    const textPdf = buildMinimalPdf([
      'BT /F1 12 Tf 72 720 Td (Invoice #TEXT-100 Total $99.00) Tj ET',
    ]);
    const textResult = OCRResultSchema.parse(
      await provider.extract({
        filename: 'text.pdf',
        mimeType: 'application/pdf',
        buffer: textPdf,
      }),
    );
    assert.equal(textResult.metadata?.isLikelyScanned, false);
    assert.equal(textResult.metadata?.needsVisualOcr, false);
    assert.equal(textResult.metadata?.hasEmbeddedImages, false);

    const imageOnlyPdf = Buffer.from(
      [
        '%PDF-1.4',
        '1 0 obj',
        '<< /Type /Catalog /Pages 2 0 R >>',
        'endobj',
        '2 0 obj',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        'endobj',
        '3 0 obj',
        '<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>',
        'endobj',
        '4 0 obj',
        '<< /Type /XObject /Subtype /Image /Width 10 /Height 10 /Length 4 >>',
        'stream',
        '\x00\x01\x02\x03',
        'endstream',
        'endobj',
        '5 0 obj',
        '<< /Length 22 >>',
        'stream',
        'q 10 0 0 10 0 0 cm /Im0 Do Q',
        'endstream',
        'endobj',
        '%%EOF',
      ].join('\n'),
      'latin1',
    );
    const scannedResult = OCRResultSchema.parse(
      await provider.extract({
        filename: 'scanned.pdf',
        mimeType: 'application/pdf',
        buffer: imageOnlyPdf,
      }),
    );
    assert.equal(scannedResult.metadata?.isLikelyScanned, true);
    assert.equal(scannedResult.metadata?.needsVisualOcr, true);
    assert.equal(scannedResult.metadata?.hasEmbeddedImages, true);
  });

  it('VLMOCRProvider validates healthCheck and extracts OCRResult via mocked Vision API', async () => {
    const prevKey = process.env.OCR_VLM_API_KEY;
    delete process.env.OCR_VLM_API_KEY;

    try {
      const noKeyProvider = new VLMOCRProvider();
      const unconfiguredHealth = await noKeyProvider.healthCheck();
      assert.equal(unconfiguredHealth.ok, false);
      assert.match(unconfiguredHealth.details ?? '', /OCR_VLM_API_KEY|MCP Harness/i);

      const configuredHealth = await noKeyProvider.healthCheck({ apiKey: 'test-key' });
      assert.equal(configuredHealth.ok, true);
      assert.match(configuredHealth.details ?? '', /gpt-4o-mini/);

      let capturedUrl = '';
      let capturedAuth = '';
      let capturedBody: Record<string, unknown> | null = null;

      const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const mockFetch: typeof fetch = async (url, init) => {
        capturedUrl = String(url);
        const headers = init?.headers as Record<string, string>;
        capturedAuth = headers?.Authorization ?? '';
        capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: '# INVOICE #VLM-42\nVendor: Vision Corp\nTotal: $320.00',
                },
              },
            ],
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        );
      };

      const vlmProvider = new VLMOCRProvider({
        baseUrl: 'https://vlm.example.test/v1/',
        apiKey: 'secret-vlm-key',
        model: 'gpt-4o-mini',
        fetchImpl: mockFetch,
      });

      const result = OCRResultSchema.parse(
        await vlmProvider.extract({
          filename: 'scan-vlm.png',
          mimeType: 'image/png',
          buffer: fakePng,
        }),
      );

      assert.equal(capturedUrl, 'https://vlm.example.test/v1/chat/completions');
      assert.equal(capturedAuth, 'Bearer secret-vlm-key');
      assert.ok(capturedBody);
      const messages = (capturedBody as { messages: Array<{ content: unknown }> }).messages;
      const userParts = messages[1].content as Array<{
        type: string;
        image_url?: { url: string };
      }>;
      const imagePart = userParts.find((p) => p.type === 'image_url');
      assert.ok(imagePart?.image_url?.url.startsWith('data:image/png;base64,'));
      assert.equal(
        imagePart?.image_url?.url,
        `data:image/png;base64,${fakePng.toString('base64')}`,
      );

      assert.equal(result.providerId, 'vlm-ocr');
      assert.equal(result.averageConfidence, 0.94);
      assert.equal(result.pages.length, 1);
      assert.equal(result.pages[0].blocks.length, 3);
      assert.match(result.rawText, /INVOICE #VLM-42/);
      assert.match(result.markdown, /Total: \$320\.00/);
      assert.equal(result.metadata?.model, 'gpt-4o-mini');
      assert.equal(result.metadata?.filename, 'scan-vlm.png');

      // Verify default registry registration preserves backwards compatibility & capability routing
      const registry = registerDefaultOCRProviders(new PluginRegistry());
      assert.equal(registry.resolveOCR('image/png').id, 'mock-ocr');
      assert.equal(
        registry.resolveOCR('image/png', { preferCapability: 'vlm' }).id,
        'vlm-ocr',
      );
    } finally {
      if (prevKey !== undefined) {
        process.env.OCR_VLM_API_KEY = prevKey;
      }
    }
  });

  it('VLMOCRProvider prefers typed options.apiConfig over options.extra.apiConfig and constructor options', async () => {
    let capturedUrl = '';
    let capturedAuth = '';
    let capturedModel = '';

    const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const mockFetch: typeof fetch = async (url, init) => {
      capturedUrl = String(url);
      const headers = init?.headers as Record<string, string>;
      capturedAuth = headers?.Authorization ?? '';
      const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string };
      capturedModel = body.model ?? '';
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Typed apiConfig OCR' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const provider = new VLMOCRProvider({
      baseUrl: 'https://ctor.example/v1',
      apiKey: 'ctor-key',
      model: 'ctor-model',
      fetchImpl: mockFetch,
    });

    const typedRes = await provider.extract(
      { filename: 'doc.png', mimeType: 'image/png', buffer: fakePng },
      {
        apiConfig: {
          baseUrl: 'https://typed.example/v1',
          apiKey: 'typed-key',
          model: 'typed-model',
        },
        extra: {
          apiConfig: {
            baseUrl: 'https://extra.example/v1',
            apiKey: 'extra-key',
            model: 'extra-model',
          },
        },
      },
    );

    assert.equal(capturedUrl, 'https://typed.example/v1/chat/completions');
    assert.equal(capturedAuth, 'Bearer typed-key');
    assert.equal(capturedModel, 'typed-model');
    assert.equal(typedRes.metadata?.model, 'typed-model');

    // Falls back to options.extra.apiConfig when options.apiConfig is omitted
    await provider.extract(
      { filename: 'doc.png', mimeType: 'image/png', buffer: fakePng },
      {
        extra: {
          apiConfig: {
            baseUrl: 'https://extra.example/v1',
            apiKey: 'extra-key',
            model: 'extra-model',
          },
        },
      },
    );

    assert.equal(capturedUrl, 'https://extra.example/v1/chat/completions');
    assert.equal(capturedAuth, 'Bearer extra-key');
    assert.equal(capturedModel, 'extra-model');
  });

  it('BUILTIN_WORKER_PROVIDER_IDS stays aligned with WORKER_PROVIDER_FACTORIES', () => {
    assert.deepEqual(
      BUILTIN_WORKER_PROVIDER_IDS,
      Array.from(WORKER_PROVIDER_FACTORIES.keys()),
    );
    assert.ok(BUILTIN_WORKER_PROVIDER_IDS.includes('pdf-text'));
    assert.ok(BUILTIN_WORKER_PROVIDER_IDS.includes('tesseract'));
    assert.ok(BUILTIN_WORKER_PROVIDER_IDS.includes('mock-ocr'));
  });
});
