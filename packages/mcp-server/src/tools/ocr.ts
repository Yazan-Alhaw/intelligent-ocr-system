import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { OCRCapabilitySchema, OCRPageSchema } from '@ocr-mvp/core';
import {
  MCP_ACTOR,
  McpToolContext,
  buildInlineImageContentIfSupported,
  buildOcrCatalog,
  errResult,
  inspectJobFile,
  okJson,
} from '../helpers.js';

export function registerOcrTool(server: McpServer, ctx: McpToolContext): void {
  const { engine, registry } = ctx;

  server.tool(
    'ocr_document',
    'Flexible OCR tool: (1) Submit markdown produced by the connected MCP AI harness (providerId="mcp-harness"), (2) Fetch the job file + inline image + OCR provider catalog for harness self-OCR (returnDocumentForHarness=true or default when no provider/markdown is given), or (3) Run a registered server OCR provider (ocrProviderId, preferCapability, or runServerOcr=true).',
    {
      jobId: z.string().min(1).describe('Document job ID.'),
      markdown: z
        .string()
        .min(1)
        .optional()
        .describe('OCR markdown produced by the connected MCP harness to submit for this job.'),
      rawText: z
        .string()
        .optional()
        .describe('Optional raw plain text alongside markdown when submitting harness OCR.'),
      averageConfidence: z
        .number()
        .min(0)
        .max(1)
        .optional()
        .describe('Optional confidence score (0..1) when submitting harness OCR.'),
      pages: z
        .array(OCRPageSchema)
        .optional()
        .describe('Optional structured OCR pages when submitting harness OCR.'),
      returnDocumentForHarness: z
        .boolean()
        .optional()
        .describe(
          'When true (or when markdown, ocrProviderId, preferCapability, and runServerOcr are all omitted), return document inspection, available OCR providers, resourceUri, and an inline image block if supported.',
        ),
      ocrProviderId: z
        .string()
        .min(1)
        .optional()
        .describe('Explicit server OCR provider ID to run (e.g., pdf-text, vlm-ocr, mock-ocr, tesseract).'),
      preferCapability: OCRCapabilitySchema.optional().describe(
        'Auto-select a server OCR provider by capability (fast-text, image-ocr, complex-layout, vlm, multilingual).',
      ),
      runServerOcr: z
        .boolean()
        .optional()
        .describe('Explicitly trigger server-side OCR auto-routing.'),
      waitForOcr: z
        .boolean()
        .default(true)
        .describe('When running server OCR, wait for completion before returning (default: true).'),
    },
    async (args) => {
      try {
        // Mode A: Submit OCR produced by the MCP harness
        if (args.markdown !== undefined) {
          const job = await engine.submitOcrResult(
            args.jobId,
            {
              markdown: args.markdown,
              rawText: args.rawText,
              averageConfidence: args.averageConfidence,
              pages: args.pages,
              providerId: 'mcp-harness',
              metadata: { harness: 'mcp-client' },
            },
            { actor: MCP_ACTOR },
          );

          return okJson({
            jobId: job.id,
            status: job.status,
            ocrProviderId: job.ocrProviderId,
            markdownPreview: job.ocrResult?.markdown.slice(0, 1200) ?? '',
          });
        }

        const shouldRunServerOcr =
          args.ocrProviderId !== undefined ||
          args.preferCapability !== undefined ||
          args.runServerOcr === true;

        // Mode B: Return document/image + OCR provider catalog for MCP harness self-OCR
        if (args.returnDocumentForHarness || !shouldRunServerOcr) {
          const job = await engine.getDocument(args.jobId);
          if (!job) {
            throw new Error(`Document "${args.jobId}" not found`);
          }

          const [inspected, availableOcrProviders] = await Promise.all([
            inspectJobFile(job),
            buildOcrCatalog(engine, registry),
          ]);

          const imageBlock = inspected
            ? buildInlineImageContentIfSupported(inspected.buffer, job.mimeType)
            : null;
          const resourceUri = `ocr://jobs/${job.id}/file`;

          return okJson(
            {
              jobId: job.id,
              filename: job.filename,
              mimeType: job.mimeType,
              status: job.status,
              documentInspection: inspected?.inspection ?? null,
              resourceUri,
              availableOcrProviders,
              instructions: imageBlock
                ? `The document image is attached directly in this response. Perform OCR using your vision capabilities and submit the extracted markdown via ocr_document({ jobId: "${job.id}", markdown: "..." }), or choose a server provider via ocr_document({ jobId: "${job.id}", ocrProviderId: "..." }).`
                : `Read the document file via MCP resource "${resourceUri}", perform OCR (or choose a server provider via ocr_document({ jobId: "${job.id}", ocrProviderId: "..." })), and submit markdown via ocr_document({ jobId: "${job.id}", markdown: "..." }).`,
            },
            imageBlock,
          );
        }

        // Mode C: Run server-side OCR provider
        let job = await engine.enqueueOcr(args.jobId, {
          providerId: args.ocrProviderId,
          preferCapability: args.preferCapability,
          actor: MCP_ACTOR,
        });

        if (args.waitForOcr) {
          const completed = await engine.waitForJob(job.id);
          if (completed) {
            job = completed;
          }
        }

        const inspected = await inspectJobFile(job);
        const response: Record<string, unknown> = {
          jobId: job.id,
          status: job.status,
          ocrProviderId: job.ocrProviderId,
          filename: job.filename,
          mimeType: job.mimeType,
          documentInspection: inspected?.inspection ?? null,
          markdownPreview: job.ocrResult?.markdown.slice(0, 1200) ?? null,
          ocrMetadata: job.ocrResult?.metadata ?? null,
        };
        if (job.errorMessage) {
          response.errorMessage = job.errorMessage;
        }

        return okJson(response);
      } catch (err) {
        return errResult(err);
      }
    },
  );
}
