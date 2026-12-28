import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  BadInputError,
  DocumentStatusSchema,
  DocumentTypeSchema,
  ForbiddenError,
  NotFoundError,
  OCRCapabilitySchema,
  ReviewDocumentInputSchema,
  SAFE_INLINE_MIME_TYPES,
  SubmitOcrResultInputSchema,
  assertSafeUpload,
  inferMimeType,
  isPathStrictlyInsideDir,
  resolveCanonicalDir,
  sanitizeDispositionFilename,
  type OCRCapability,
  type WorkflowEngine,
} from '@ocr-mvp/core';
import {
  inspectDocumentForOcr,
  type DocumentOcrInspection,
} from '@ocr-mvp/ocr';
import { SAMPLE_EXTENSIONS } from './health.js';

export interface DocumentRoutesDeps {
  engine: WorkflowEngine;
  uploadsDir: string;
  samplesDir: string;
}

const JsonUploadBodySchema = z.object({
  filename: z.string().min(1),
  mimeType: z.string().min(1),
  base64: z.string().min(1),
  autoOcr: z.boolean().optional(),
  ocrProviderId: z.string().min(1).optional(),
  preferCapability: OCRCapabilitySchema.optional(),
});

const SampleIngestBodySchema = z
  .object({
    autoOcr: z.boolean().optional(),
    ocrProviderId: z.string().min(1).optional(),
    preferCapability: OCRCapabilitySchema.optional(),
  })
  .optional();

const ListDocumentsQuerySchema = z.object({
  status: DocumentStatusSchema.optional(),
  limit: z.coerce.number().int().positive().max(500).optional(),
});

const EnqueueOcrBodySchema = z
  .object({
    providerId: z.string().min(1).optional(),
    preferCapability: OCRCapabilitySchema.optional(),
  })
  .optional();

const ExtractBodySchema = z
  .object({
    providerId: z.string().min(1).optional(),
    documentTypeHint: DocumentTypeSchema.optional(),
    structuredData: z.unknown().optional(),
    autoApprove: z.boolean().optional(),
    reviewDecision: z.enum(['approve', 'reject']).optional(),
  })
  .optional();

const SyncBodySchema = z.object({
  integrationId: z.string().min(1).optional(),
  targetEntity: z.string().min(1),
  dryRun: z.boolean().optional(),
});

function parseBooleanFlag(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1') return true;
    if (normalized === 'false' || normalized === '0') return false;
  }
  return undefined;
}

function parseOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function sanitizeSampleName(name: string): string {
  if (
    !name ||
    name.includes('..') ||
    name.includes('/') ||
    name.includes('\\') ||
    path.basename(name) !== name
  ) {
    throw new BadInputError(`Invalid sample name "${name}"`);
  }
  return name;
}

async function resolveSafeDocumentFilePath(
  filePath: string,
  uploadsDir: string,
  samplesDir: string,
): Promise<string | null> {
  const resolvedFilePath = path.resolve(filePath);
  const resolvedUploadsDir = path.resolve(uploadsDir);
  const resolvedSamplesDir = path.resolve(samplesDir);
  if (
    !isPathStrictlyInsideDir(resolvedFilePath, resolvedUploadsDir) &&
    !isPathStrictlyInsideDir(resolvedFilePath, resolvedSamplesDir)
  ) {
    return null;
  }

  const canonicalFilePath = await fs.realpath(resolvedFilePath);
  const [canonicalUploadsDir, canonicalSamplesDir] = await Promise.all([
    resolveCanonicalDir(uploadsDir),
    resolveCanonicalDir(samplesDir),
  ]);
  if (
    !isPathStrictlyInsideDir(canonicalFilePath, canonicalUploadsDir) &&
    !isPathStrictlyInsideDir(canonicalFilePath, canonicalSamplesDir)
  ) {
    return null;
  }

  return canonicalFilePath;
}

async function inspectDocumentFileSafely(
  filePath: string,
  mimeType: string,
  filename: string,
  uploadsDir: string,
  samplesDir: string,
): Promise<DocumentOcrInspection | null> {
  try {
    const canonicalFilePath = await resolveSafeDocumentFilePath(
      filePath,
      uploadsDir,
      samplesDir,
    );
    if (!canonicalFilePath) {
      return null;
    }
    const buffer = await fs.readFile(canonicalFilePath);
    return inspectDocumentForOcr(buffer, mimeType, filename);
  } catch {
    return null;
  }
}

/**
 * Registers document ingestion, inspection, file streaming, OCR, AI extraction,
 * human review, and integration sync routes.
 */
export function registerDocumentRoutes(
  app: FastifyInstance,
  deps: DocumentRoutesDeps,
): void {
  const { engine, uploadsDir, samplesDir } = deps;

  app.post('/api/documents', async (request, reply) => {
    if (request.isMultipart()) {
      const query = (request.query ?? {}) as Record<string, unknown>;
      const fields: Record<string, unknown> = {};
      let fileData:
        | { filename: string; mimeType: string; buffer: Buffer }
        | undefined;

      for await (const part of request.parts()) {
        if (part.type === 'file') {
          if (part.fieldname === 'file' || !fileData) {
            const buffer = await part.toBuffer();
            const filename = part.filename || 'upload.bin';
            fileData = {
              filename,
              mimeType: part.mimetype || inferMimeType(filename),
              buffer,
            };
          } else {
            await part.toBuffer();
          }
        } else {
          fields[part.fieldname] = part.value;
        }
      }

      if (!fileData) {
        throw new BadInputError('Multipart request must include a "file" field');
      }

      assertSafeUpload(
        fileData.filename,
        fileData.mimeType,
        fileData.buffer.byteLength,
      );

      const autoOcr = parseBooleanFlag(fields.autoOcr ?? query.autoOcr);
      const ocrProviderId = parseOptionalString(
        fields.ocrProviderId ?? query.ocrProviderId,
      );
      const rawPreferCapability = parseOptionalString(
        fields.preferCapability ?? query.preferCapability,
      );
      const preferCapability: OCRCapability | undefined = rawPreferCapability
        ? OCRCapabilitySchema.parse(rawPreferCapability)
        : undefined;

      const document = await engine.ingestDocument({
        filename: fileData.filename,
        mimeType: fileData.mimeType,
        buffer: fileData.buffer,
        autoOcr,
        ocrProviderId,
        preferCapability,
      });
      return reply.status(201).send({ document });
    }

    const body = JsonUploadBodySchema.parse(request.body);
    const buffer = Buffer.from(body.base64, 'base64');
    assertSafeUpload(body.filename, body.mimeType, buffer.byteLength);

    const document = await engine.ingestDocument({
      filename: body.filename,
      mimeType: body.mimeType,
      buffer,
      autoOcr: body.autoOcr,
      ocrProviderId: body.ocrProviderId,
      preferCapability: body.preferCapability,
    });
    return reply.status(201).send({ document });
  });

  app.post('/api/documents/sample/:name', async (request, reply) => {
    const { name } = request.params as { name: string };
    const safeName = sanitizeSampleName(name);
    if (!SAMPLE_EXTENSIONS.has(path.extname(safeName).toLowerCase())) {
      throw new BadInputError(`Unsupported sample file type "${safeName}"`);
    }

    const resolvedSamplesDir = path.resolve(samplesDir);
    const samplePath = path.resolve(resolvedSamplesDir, safeName);
    if (!isPathStrictlyInsideDir(samplePath, resolvedSamplesDir)) {
      throw new BadInputError(`Invalid sample path "${name}"`);
    }

    let buffer: Buffer;
    try {
      buffer = await fs.readFile(samplePath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new NotFoundError(`Sample "${safeName}" not found`);
      }
      throw err;
    }

    const query = (request.query ?? {}) as Record<string, unknown>;
    const body = SampleIngestBodySchema.parse(request.body ?? undefined);
    const autoOcr = body?.autoOcr ?? parseBooleanFlag(query.autoOcr);
    const ocrProviderId =
      body?.ocrProviderId ?? parseOptionalString(query.ocrProviderId);
    const rawQueryCapability = parseOptionalString(query.preferCapability);
    const preferCapability =
      body?.preferCapability ??
      (rawQueryCapability
        ? OCRCapabilitySchema.parse(rawQueryCapability)
        : undefined);

    const document = await engine.ingestDocument({
      filename: safeName,
      mimeType: inferMimeType(safeName),
      buffer,
      autoOcr,
      ocrProviderId,
      preferCapability,
    });
    return reply.status(201).send({ document });
  });

  app.get('/api/documents', async (request) => {
    const query = ListDocumentsQuerySchema.parse(request.query);
    const documents = await engine.listDocuments(query);
    return { documents };
  });

  app.get('/api/documents/:id', async (request) => {
    const { id } = request.params as { id: string };
    const document = await engine.getDocument(id);
    if (!document) {
      throw new NotFoundError(`Document "${id}" not found`);
    }
    const [auditEvents, ocrInspection] = await Promise.all([
      engine.getAuditEvents(id),
      inspectDocumentFileSafely(
        document.filePath,
        document.mimeType,
        document.filename,
        uploadsDir,
        samplesDir,
      ),
    ]);
    return { document, auditEvents, ocrInspection };
  });

  app.get('/api/documents/:id/file', async (request, reply) => {
    const { id } = request.params as { id: string };
    const document = await engine.getDocument(id);
    if (!document) {
      throw new NotFoundError(`Document "${id}" not found`);
    }

    let canonicalFilePath: string | null;
    try {
      canonicalFilePath = await resolveSafeDocumentFilePath(
        document.filePath,
        uploadsDir,
        samplesDir,
      );
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new NotFoundError(`File for document "${id}" not found on disk`);
      }
      throw err;
    }

    if (!canonicalFilePath) {
      throw new ForbiddenError('Access to document file path is forbidden');
    }

    const safeHeaderFilename = sanitizeDispositionFilename(document.filename);
    const normalizedMime =
      document.mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
    const isSafeInline = SAFE_INLINE_MIME_TYPES.has(normalizedMime);

    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Content-Security-Policy', "default-src 'none'; sandbox");

    if (isSafeInline) {
      reply.header('Content-Type', document.mimeType);
      reply.header(
        'Content-Disposition',
        `inline; filename="${safeHeaderFilename}"`,
      );
    } else {
      reply.header('Content-Type', 'application/octet-stream');
      reply.header(
        'Content-Disposition',
        `attachment; filename="${safeHeaderFilename}"`,
      );
    }

    return reply.send(fsSync.createReadStream(canonicalFilePath));
  });

  app.post('/api/documents/:id/ocr', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = EnqueueOcrBodySchema.parse(request.body ?? undefined);
    const document = await engine.enqueueOcr(id, {
      providerId: body?.providerId,
      preferCapability: body?.preferCapability,
    });
    return reply.status(202).send({ document });
  });

  app.post('/api/documents/:id/ocr/submit', async (request) => {
    const { id } = request.params as { id: string };
    const body = SubmitOcrResultInputSchema.parse(request.body);
    const updated = await engine.submitOcrResult(id, body, {
      actor: { type: 'mcp_harness', id: body.providerId ?? 'mcp-harness' },
    });
    return { document: updated };
  });

  app.post('/api/documents/:id/extract', async (request) => {
    const { id } = request.params as { id: string };
    const body = ExtractBodySchema.parse(request.body ?? undefined);

    const document =
      body?.structuredData !== undefined
        ? await engine.submitStructuredData(id, body.structuredData, {
            autoApprove: body.autoApprove,
            reviewDecision: body.reviewDecision,
          })
        : await engine.extractWithAI(id, {
            providerId: body?.providerId,
            documentTypeHint: body?.documentTypeHint,
            autoApprove: body?.autoApprove,
            reviewDecision: body?.reviewDecision,
          });

    return { document };
  });

  app.patch('/api/documents/:id/review', async (request) => {
    const { id } = request.params as { id: string };
    const input = ReviewDocumentInputSchema.parse(request.body);
    const document = await engine.reviewDocument(id, input);
    return { document };
  });

  app.post('/api/documents/:id/sync', async (request) => {
    const { id } = request.params as { id: string };
    const body = SyncBodySchema.parse(request.body);
    return engine.pushToIntegration(id, {
      integrationId: body.integrationId,
      targetEntity: body.targetEntity,
      dryRun: body.dryRun,
    });
  });
}
