import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { PluginRegistry, WorkflowEngine } from '@ocr-mvp/core';
import {
  McpToolContext,
  OcrMcpServerOptions,
  buildOcrCatalog,
  inspectJobFile,
  resolveAllowedDirs,
  type OcrCatalogEntry,
} from './helpers.js';
import { registerMcpResources } from './resources.js';
import { registerExtractTool } from './tools/extract.js';
import { registerIngestTool } from './tools/ingest.js';
import { registerOcrTool } from './tools/ocr.js';
import { registerGetJobStatusTool } from './tools/status.js';
import { registerPushToCrmTool } from './tools/sync.js';

export {
  buildOcrCatalog,
  inspectJobFile,
  type OcrCatalogEntry,
  type OcrMcpServerOptions,
};

export function createOcrMcpServer(
  engine: WorkflowEngine,
  registry: PluginRegistry,
  options?: OcrMcpServerOptions,
): McpServer {
  const ctx: McpToolContext = {
    engine,
    registry,
    allowedDirs: resolveAllowedDirs(options),
  };

  const server = new McpServer({
    name: 'ocr-mvp-mcp',
    version: '0.1.0',
  });

  registerIngestTool(server, ctx);
  registerOcrTool(server, ctx);
  registerExtractTool(server, ctx);
  registerPushToCrmTool(server, ctx);
  registerGetJobStatusTool(server, ctx);
  registerMcpResources(server, ctx);

  return server;
}
