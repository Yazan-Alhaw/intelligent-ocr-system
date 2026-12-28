import { z } from 'zod';
import type { HealthStatus } from './common.js';

export const OCRCapabilitySchema = z.enum([
  'fast-text',
  'image-ocr',
  'complex-layout',
  'vlm',
  'multilingual',
]);
export type OCRCapability = z.infer<typeof OCRCapabilitySchema>;

export const BoundingBoxSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});
export type BoundingBox = z.infer<typeof BoundingBoxSchema>;

export const OCRBlockSchema = z.object({
  text: z.string(),
  confidence: z.number().min(0).max(1).optional(),
  bbox: BoundingBoxSchema.optional(),
  blockType: z.enum(['paragraph', 'line', 'word', 'table', 'heading']).optional(),
});
export type OCRBlock = z.infer<typeof OCRBlockSchema>;

export const OCRPageSchema = z.object({
  pageNumber: z.number().int().positive(),
  text: z.string(),
  blocks: z.array(OCRBlockSchema).default([]),
  confidence: z.number().min(0).max(1).optional(),
  width: z.number().optional(),
  height: z.number().optional(),
});
export type OCRPage = z.infer<typeof OCRPageSchema>;

export const OCRResultSchema = z.object({
  providerId: z.string(),
  rawText: z.string(),
  markdown: z.string(),
  pages: z.array(OCRPageSchema).default([]),
  averageConfidence: z.number().min(0).max(1),
  durationMs: z.number().nonnegative(),
  metadata: z.record(z.unknown()).optional(),
});
export type OCRResult = z.infer<typeof OCRResultSchema>;

export const OCRDocumentInputSchema = z.object({
  documentId: z.string().optional(),
  filename: z.string(),
  mimeType: z.string(),
  filePath: z.string().optional(),
  buffer: z.instanceof(Uint8Array).optional(),
});
export type OCRDocumentInput = z.infer<typeof OCRDocumentInputSchema>;

export const OCRApiConfigSchema = z.object({
  baseUrl: z.string().optional(),
  apiKey: z.string().optional(),
  model: z.string().optional(),
});
export type OCRApiConfig = z.infer<typeof OCRApiConfigSchema>;

export const OCROptionsSchema = z.object({
  language: z.string().optional(),
  preferCapability: OCRCapabilitySchema.optional(),
  apiConfig: OCRApiConfigSchema.optional(),
  extra: z.record(z.unknown()).optional(),
});
export type OCROptions = z.infer<typeof OCROptionsSchema>;

export const SubmitOcrResultInputSchema = z.object({
  markdown: z.string().min(1),
  rawText: z.string().optional(),
  providerId: z.string().min(1).default('mcp-harness'),
  averageConfidence: z.number().min(0).max(1).default(0.95),
  durationMs: z.number().nonnegative().default(0),
  pages: z.array(OCRPageSchema).optional(),
  metadata: z.record(z.unknown()).optional(),
});
export type SubmitOcrResultInput = z.infer<typeof SubmitOcrResultInputSchema>;

export interface OCRProvider {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly supportedMimeTypes: readonly string[];
  readonly capabilities: readonly OCRCapability[];
  healthCheck(config?: Record<string, unknown>): Promise<HealthStatus>;
  extract(input: OCRDocumentInput, options?: OCROptions): Promise<OCRResult>;
}
