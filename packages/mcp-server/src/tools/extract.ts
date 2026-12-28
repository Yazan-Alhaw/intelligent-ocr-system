import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { DocumentTypeSchema } from '@ocr-mvp/core';
import { MCP_ACTOR, McpToolContext, errResult, okJson } from '../helpers.js';

export function registerExtractTool(server: McpServer, ctx: McpToolContext): void {
  const { engine } = ctx;

  server.tool(
    'extract_fields',
    'Persist structured fields extracted by the MCP harness (zero API cost when structuredData is supplied) or invoke an AI/heuristic extraction provider.',
    {
      jobId: z.string().min(1).describe('Document job ID.'),
      structuredData: z
        .record(z.unknown())
        .optional()
        .describe(
          'ExtractedDocument JSON produced by the MCP harness (extractedBy defaults to mcp_harness/mcp-client if omitted).',
        ),
      aiProviderId: z
        .string()
        .min(1)
        .optional()
        .describe('AI provider ID to use when structuredData is omitted (e.g., heuristic, openai-compatible).'),
      documentTypeHint: DocumentTypeSchema.optional().describe(
        'Optional document type hint for AI/heuristic extraction.',
      ),
      autoApprove: z
        .boolean()
        .optional()
        .describe('Automatically approve the document after extraction.'),
      reviewDecision: z
        .enum(['approve', 'reject'])
        .optional()
        .describe('Explicit review decision to apply immediately.'),
    },
    async (args) => {
      try {
        let job;
        if (args.structuredData !== undefined) {
          const payload = { ...args.structuredData };
          if (!payload.extractedBy) {
            payload.extractedBy = { mode: 'mcp_harness', actor: 'mcp-client' };
          }
          job = await engine.submitStructuredData(args.jobId, payload, {
            actor: MCP_ACTOR,
            aiMode: 'mcp_harness',
            aiProviderId: 'mcp-client',
            autoApprove: args.autoApprove,
            reviewDecision: args.reviewDecision,
          });
        } else {
          job = await engine.extractWithAI(args.jobId, {
            providerId: args.aiProviderId,
            documentTypeHint: args.documentTypeHint,
            actor: MCP_ACTOR,
            autoApprove: args.autoApprove,
            reviewDecision: args.reviewDecision,
          });
        }

        return okJson({
          jobId: job.id,
          status: job.status,
          overallConfidence: job.overallConfidence,
          extractedDoc: job.extractedDoc,
        });
      } catch (err) {
        return errResult(err);
      }
    },
  );
}
