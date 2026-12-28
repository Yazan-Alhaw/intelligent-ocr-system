import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  ALLOWED_DOCUMENT_EXTENSIONS,
  OCRCapabilitySchema,
  assertSafeUpload,
  inferMimeType,
  isPathStrictlyInsideDir,
  resolveCanonicalDir,
} from '@ocr-mvp/core';
import { inspectDocumentForOcr } from '@ocr-mvp/ocr';
import {
  MCP_ACTOR,
  McpToolContext,
  buildInlineImageContentIfSupported,
  errResult,
  okJson,
} from '../helpers.js';

export function registerIngestTool(server: McpServer, ctx: McpToolContext): void {
  const { engine, allowedDirs } = ctx;

  server.tool(
    'ingest_document',
    'Ingest a document from a local filePath (restricted to allowed directories and document extensions) or base64Content. Supports server OCR (auto/server) or MCP Harness Self-OCR (ocrMode="mcp_harness", which returns inline image blocks directly to the connected AI harness).',
    {
      filename: z
        .string()
        .min(1)
        .optional()
        .describe('Document filename (optional if filePath is provided).'),
      filePath: z
        .string()
        .min(1)
        .optional()
        .describe('Absolute or relative local file path to ingest (must reside inside an allowed directory).'),
      base64Content: z
        .string()
        .min(1)
        .optional()
        .describe('Base64-encoded file bytes (alternative to filePath).'),
      mimeType: z
        .string()
        .min(1)
        .optional()
        .describe('MIME type (inferred from filename extension if omitted).'),
      ocrMode: z
        .enum(['auto', 'mcp_harness', 'server'])
        .default('auto')
        .describe(
          'OCR execution mode: "auto" or "server" uses autoOcr/server OCR providers; "mcp_harness" skips server OCR and returns the document (with inline image block for images) so the MCP AI harness can perform OCR itself.',
        ),
      autoOcr: z
        .boolean()
        .default(true)
        .describe('Automatically enqueue server OCR after ingestion when ocrMode is not "mcp_harness" (default: true).'),
      ocrProviderId: z
        .string()
        .min(1)
        .optional()
        .describe('Explicit OCR provider ID (e.g., pdf-text, vlm-ocr, mock-ocr, tesseract).'),
      preferCapability: OCRCapabilitySchema.optional().describe(
        'Preferred OCR capability when auto-selecting a provider.',
      ),
      waitForOcr: z
        .boolean()
        .default(false)
        .describe('If true, wait for server OCR completion and return a markdownPreview.'),
    },
    async (args) => {
      try {
        if (!args.filePath && !args.base64Content) {
          throw new Error('Either filePath or base64Content must be provided.');
        }

        let resolvedFilename: string;
        let resolvedMimeType: string;
        let buffer: Buffer;

        if (args.base64Content !== undefined) {
          if (!args.filename) {
            throw new Error('filename is required when base64Content is provided.');
          }
          resolvedFilename = path.basename(args.filename);
          resolvedMimeType = args.mimeType ?? inferMimeType(resolvedFilename);
          buffer = Buffer.from(args.base64Content, 'base64');

          assertSafeUpload(resolvedFilename, resolvedMimeType, buffer.byteLength, {
            requireAllowedExtension: true,
          });
        } else {
          const resolvedInputPath = path.resolve(args.filePath!);
          let canonicalFilePath: string;
          try {
            canonicalFilePath = await fs.realpath(resolvedInputPath);
          } catch {
            throw new Error(`File not found or inaccessible: "${args.filePath}"`);
          }

          const stat = await fs.stat(canonicalFilePath);
          if (!stat.isFile()) {
            throw new Error(`Path is not a regular file: "${args.filePath}"`);
          }

          const canonicalAllowedDirs = await Promise.all(
            allowedDirs.map((dir) => resolveCanonicalDir(dir)),
          );
          const isAllowed = canonicalAllowedDirs.some((allowedDir) =>
            isPathStrictlyInsideDir(canonicalFilePath, allowedDir),
          );
          if (!isAllowed) {
            throw new Error(
              `Access denied: "${args.filePath}" is outside the allowed document directories.`,
            );
          }

          const sourceExt = path.extname(canonicalFilePath).toLowerCase();
          if (!sourceExt || !ALLOWED_DOCUMENT_EXTENSIONS.has(sourceExt)) {
            throw new Error(
              `Disallowed file extension "${sourceExt || '(none)'}" for "${path.basename(canonicalFilePath)}". Allowed document extensions: ${Array.from(ALLOWED_DOCUMENT_EXTENSIONS).join(', ')}.`,
            );
          }

          resolvedFilename = path.basename(args.filename ?? canonicalFilePath);
          resolvedMimeType = args.mimeType ?? inferMimeType(resolvedFilename);
          buffer = await fs.readFile(canonicalFilePath);

          assertSafeUpload(resolvedFilename, resolvedMimeType, buffer.byteLength, {
            requireAllowedExtension: true,
          });
        }

        const documentInspection = inspectDocumentForOcr(
          buffer,
          resolvedMimeType,
          resolvedFilename,
        );

        const isHarnessMode = args.ocrMode === 'mcp_harness';
        const shouldAutoOcr = isHarnessMode ? false : args.autoOcr;

        // Always pass buffer so WorkflowEngine stores it via FileStorage under <uuid>-<sanitizedBasename>.
        let job = await engine.ingestDocument({
          filename: resolvedFilename,
          mimeType: resolvedMimeType,
          buffer,
          autoOcr: shouldAutoOcr,
          ocrProviderId: isHarnessMode ? undefined : args.ocrProviderId,
          preferCapability: isHarnessMode ? undefined : args.preferCapability,
          actor: MCP_ACTOR,
        });

        const resourceUri = `ocr://jobs/${job.id}/file`;

        if (isHarnessMode) {
          const imageBlock = buildInlineImageContentIfSupported(buffer, resolvedMimeType);
          return okJson(
            {
              jobId: job.id,
              status: job.status,
              ocrMode: 'mcp_harness',
              ocrProviderId: job.ocrProviderId,
              filename: job.filename,
              mimeType: job.mimeType,
              documentInspection,
              resourceUri,
              nextStep: imageBlock
                ? `The image is attached directly in this response. Perform OCR using your vision model and submit the resulting markdown via ocr_document({ jobId: "${job.id}", markdown: "..." }).`
                : `Read the document from "${resourceUri}" (or call ocr_document({ jobId: "${job.id}", ocrProviderId: "..." })) and submit markdown via ocr_document({ jobId: "${job.id}", markdown: "..." }).`,
            },
            imageBlock,
          );
        }

        if (shouldAutoOcr && args.waitForOcr) {
          const completed = await engine.waitForJob(job.id);
          if (completed) {
            job = completed;
          }
        }

        const response: Record<string, unknown> = {
          jobId: job.id,
          status: job.status,
          ocrMode: args.ocrMode,
          ocrProviderId: job.ocrProviderId,
          filename: job.filename,
          mimeType: job.mimeType,
          documentInspection,
          resourceUri,
        };

        if (job.ocrResult) {
          response.markdownPreview = job.ocrResult.markdown.slice(0, 1200);
        }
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
