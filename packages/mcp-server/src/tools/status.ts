import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { DocumentStatusSchema } from '@ocr-mvp/core';
import {
  McpToolContext,
  buildInlineImageContentIfSupported,
  buildOcrCatalog,
  errResult,
  inspectJobFile,
  okJson,
} from '../helpers.js';

export function registerGetJobStatusTool(server: McpServer, ctx: McpToolContext): void {
  const { engine, registry } = ctx;

  server.tool(
    'get_job_status',
    'Inspect a single document job (with OCR markdown, document inspection, optional inline image, extracted data, sync receipt, and audit trail) or list recent jobs alongside system plugin status and full OCR provider catalog.',
    {
      jobId: z
        .string()
        .min(1)
        .optional()
        .describe('Document job ID. Omit to list jobs, system status, and the full OCR provider catalog.'),
      status: DocumentStatusSchema.optional().describe(
        'Optional status filter when listing jobs.',
      ),
      limit: z
        .number()
        .int()
        .positive()
        .max(200)
        .default(20)
        .describe('Maximum number of jobs to return when listing (default: 20).'),
      includeOcrBlocks: z
        .boolean()
        .default(false)
        .describe('Include full ocrResult.pages blocks when inspecting a single job (default: false).'),
      includeImage: z
        .boolean()
        .default(false)
        .describe('When inspecting a single image job, attach an inline MCP image content block (default: false).'),
    },
    async (args) => {
      try {
        if (args.jobId) {
          const job = await engine.getDocument(args.jobId);
          if (!job) {
            throw new Error(`Document "${args.jobId}" not found`);
          }
          const [auditEvents, inspected] = await Promise.all([
            engine.getAuditEvents(args.jobId),
            inspectJobFile(job),
          ]);

          const detail: Record<string, unknown> = {
            jobId: job.id,
            status: job.status,
            filename: job.filename,
            mimeType: job.mimeType,
            fileResourceUri: `ocr://jobs/${job.id}/file`,
            documentInspection: inspected?.inspection ?? null,
            ocrProviderId: job.ocrProviderId,
            ocrMarkdown: job.ocrResult?.markdown ?? null,
            ocrAverageConfidence: job.ocrResult?.averageConfidence ?? null,
            aiMode: job.aiMode,
            aiProviderId: job.aiProviderId,
            overallConfidence: job.overallConfidence,
            extractedDoc: job.extractedDoc,
            targetIntegrationId: job.targetIntegrationId,
            targetEntity: job.targetEntity,
            syncReceipt: job.syncReceipt,
            errorMessage: job.errorMessage,
            createdAt: job.createdAt,
            updatedAt: job.updatedAt,
            auditEvents,
          };

          if (args.includeOcrBlocks && job.ocrResult) {
            detail.ocrPages = job.ocrResult.pages;
          }

          const imageBlock =
            args.includeImage && inspected
              ? buildInlineImageContentIfSupported(inspected.buffer, job.mimeType)
              : null;

          return okJson(detail, imageBlock);
        }

        const [jobs, systemStatus, ocrCatalog] = await Promise.all([
          engine.listDocuments({ status: args.status, limit: args.limit }),
          engine.getSystemStatus(),
          buildOcrCatalog(engine, registry),
        ]);

        return okJson({
          jobs: jobs.map((job) => ({
            jobId: job.id,
            filename: job.filename,
            mimeType: job.mimeType,
            status: job.status,
            ocrProviderId: job.ocrProviderId,
            documentType: job.extractedDoc?.documentType ?? null,
            overallConfidence: job.overallConfidence,
            targetIntegrationId: job.targetIntegrationId,
            updatedAt: job.updatedAt,
          })),
          systemStatus,
          ocrCatalog,
          registeredPlugins: {
            ocr: registry.listOCR().map((p) => p.id),
            ai: registry.listAI().map((p) => p.id),
            integrations: registry.listIntegrations().map((p) => p.id),
          },
        });
      } catch (err) {
        return errResult(err);
      }
    },
  );
}
