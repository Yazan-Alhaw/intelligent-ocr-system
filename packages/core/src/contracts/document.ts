import { z } from 'zod';
import {
  Actor,
  AiModeSchema,
  DocumentStatusSchema,
} from './common.js';
import { OCRCapability, OCRResultSchema } from './ocr.js';
import {
  DocumentTypeSchema,
  ExtractedDocumentSchema,
  ExtractedFieldSchema,
  LineItemSchema,
} from './ai.js';
import { SyncReceiptSchema } from './integration.js';

export const DocumentJobSchema = z.object({
  id: z.string(),
  filename: z.string(),
  mimeType: z.string(),
  filePath: z.string(),
  fileSize: z.number().int().nonnegative(),
  sha256: z.string(),
  status: DocumentStatusSchema,
  ocrProviderId: z.string().nullable().default(null),
  ocrResult: OCRResultSchema.nullable().default(null),
  aiMode: AiModeSchema.nullable().default(null),
  aiProviderId: z.string().nullable().default(null),
  extractedDoc: ExtractedDocumentSchema.nullable().default(null),
  overallConfidence: z.number().min(0).max(1).nullable().default(null),
  targetIntegrationId: z.string().nullable().default(null),
  targetEntity: z.string().nullable().default(null),
  syncReceipt: SyncReceiptSchema.nullable().default(null),
  errorMessage: z.string().nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type DocumentJob = z.infer<typeof DocumentJobSchema>;

export type DocumentJobPatch = Partial<Omit<DocumentJob, 'id' | 'createdAt'>>;

export interface IngestDocumentInput {
  filename: string;
  mimeType: string;
  buffer?: Buffer;
  sourceFilePath?: string;
  autoOcr?: boolean;
  ocrProviderId?: string;
  preferCapability?: OCRCapability;
  actor?: Actor;
}

export const ReviewDocumentInputSchema = z.object({
  action: z.enum(['approve', 'reject', 'save']),
  documentType: DocumentTypeSchema.optional(),
  fields: z.record(ExtractedFieldSchema).optional(),
  lineItems: z.array(LineItemSchema).optional(),
  notes: z.string().optional(),
});
export type ReviewDocumentInput = z.infer<typeof ReviewDocumentInputSchema>;
