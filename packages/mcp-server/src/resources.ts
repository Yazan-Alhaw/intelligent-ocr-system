import fs from 'node:fs/promises';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { DocumentTypeSchema, getDocumentJsonSchema } from '@ocr-mvp/core';
import type { McpToolContext } from './helpers.js';

export function registerMcpResources(server: McpServer, ctx: McpToolContext): void {
  const { engine } = ctx;

  // Resource 1: ocr://jobs/{jobId}/markdown
  server.resource(
    'job-ocr-markdown',
    new ResourceTemplate('ocr://jobs/{jobId}/markdown', {
      list: async () => {
        const jobs = await engine.listDocuments({ limit: 50 });
        return {
          resources: jobs
            .filter((job) => job.ocrResult !== null)
            .map((job) => ({
              uri: `ocr://jobs/${job.id}/markdown`,
              name: `${job.filename} (OCR Markdown)`,
              mimeType: 'text/markdown',
            })),
        };
      },
    }),
    {
      description: 'Clean OCR Markdown output for a processed document job.',
      mimeType: 'text/markdown',
    },
    async (uri, variables) => {
      const rawJobId = Array.isArray(variables.jobId)
        ? variables.jobId[0]
        : variables.jobId;
      const job = await engine.getDocument(rawJobId);
      if (!job) {
        throw new Error(`Document "${rawJobId}" not found`);
      }
      if (!job.ocrResult) {
        throw new Error(
          `Document "${rawJobId}" has no OCR markdown yet (status: ${job.status})`,
        );
      }
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'text/markdown',
            text: job.ocrResult.markdown,
          },
        ],
      };
    },
  );

  // Resource 2: ocr://schemas/{documentType}
  server.resource(
    'document-schema',
    new ResourceTemplate('ocr://schemas/{documentType}', {
      list: async () => ({
        resources: DocumentTypeSchema.options.map((docType) => ({
          uri: `ocr://schemas/${docType}`,
          name: `${docType} ExtractedDocument JSON Schema`,
          mimeType: 'application/json',
        })),
      }),
    }),
    {
      description: 'JSON Schema for ExtractedDocument by documentType.',
      mimeType: 'application/json',
    },
    async (uri, variables) => {
      const rawType = Array.isArray(variables.documentType)
        ? variables.documentType[0]
        : variables.documentType;
      const documentType = DocumentTypeSchema.parse(rawType);
      const schema = getDocumentJsonSchema(documentType);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(schema, null, 2),
          },
        ],
      };
    },
  );

  // Resource 3: ocr://jobs/{jobId}/file
  server.resource(
    'job-source-file',
    new ResourceTemplate('ocr://jobs/{jobId}/file', {
      list: async () => {
        const jobs = await engine.listDocuments({ limit: 50 });
        return {
          resources: jobs.map((job) => ({
            uri: `ocr://jobs/${job.id}/file`,
            name: `${job.filename} (Source File)`,
            mimeType: job.mimeType,
          })),
        };
      },
    }),
    {
      description: 'Original uploaded document file bytes (base64 blob) for a document job.',
    },
    async (uri, variables) => {
      const rawJobId = Array.isArray(variables.jobId)
        ? variables.jobId[0]
        : variables.jobId;
      const job = await engine.getDocument(rawJobId);
      if (!job) {
        throw new Error(`Document "${rawJobId}" not found`);
      }
      const buffer = await fs.readFile(job.filePath);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: job.mimeType,
            blob: buffer.toString('base64'),
          },
        ],
      };
    },
  );
}
