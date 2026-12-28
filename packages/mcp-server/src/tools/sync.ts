import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { MCP_ACTOR, McpToolContext, errResult, okJson } from '../helpers.js';

export function registerPushToCrmTool(server: McpServer, ctx: McpToolContext): void {
  const { engine } = ctx;

  server.tool(
    'push_to_crm',
    'Push an approved document to a configured CRM/ERP integration adapter, or preview the mapped payload with dryRun=true.',
    {
      jobId: z.string().min(1).describe('Document job ID.'),
      targetEntity: z
        .string()
        .min(1)
        .describe('Target CRM/ERP entity (e.g., invoice, expense, purchase_order, contact, company, deal).'),
      integrationId: z
        .string()
        .min(1)
        .optional()
        .describe('Integration adapter ID (defaults to settings.defaultIntegrationId, e.g., mock-erp).'),
      dryRun: z
        .boolean()
        .default(false)
        .describe('If true, return the mapped payload preview without mutating status or pushing live.'),
    },
    async (args) => {
      try {
        const result = await engine.pushToIntegration(args.jobId, {
          targetEntity: args.targetEntity,
          integrationId: args.integrationId,
          dryRun: args.dryRun,
          actor: MCP_ACTOR,
        });

        if (result.dryRun) {
          return okJson(result);
        }

        return okJson({
          jobId: result.job.id,
          status: result.job.status,
          receipt: result.receipt,
        });
      } catch (err) {
        return errResult(err);
      }
    },
  );
}
