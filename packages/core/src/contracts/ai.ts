import { z } from 'zod';
import type { HealthStatus } from './common.js';
import type { OCRResult } from './ocr.js';

export const DocumentTypeSchema = z.enum([
  'invoice',
  'receipt',
  'purchase_order',
  'contact',
  'generic',
]);
export type DocumentType = z.infer<typeof DocumentTypeSchema>;

export const ExtractedFieldSchema = z.object({
  value: z.unknown(),
  confidence: z.number().min(0).max(1),
  sourceText: z.string().optional(),
});
export type ExtractedField = z.infer<typeof ExtractedFieldSchema>;

export const LineItemSchema = z.object({
  description: z.string(),
  quantity: z.number().optional(),
  unitPrice: z.number().optional(),
  total: z.number().optional(),
  confidence: z.number().min(0).max(1).optional(),
});
export type LineItem = z.infer<typeof LineItemSchema>;

export const ExtractedBySchema = z.object({
  mode: z.enum(['mcp_harness', 'api', 'local-heuristic']),
  actor: z.string(),
});
export type ExtractedBy = z.infer<typeof ExtractedBySchema>;

export const ExtractedDocumentSchema = z.object({
  documentType: DocumentTypeSchema,
  fields: z.record(ExtractedFieldSchema),
  lineItems: z.array(LineItemSchema).default([]),
  overallConfidence: z.number().min(0).max(1),
  warnings: z.array(z.string()).default([]),
  extractedBy: ExtractedBySchema,
});
export type ExtractedDocument = z.infer<typeof ExtractedDocumentSchema>;

export interface StructureInput {
  ocrResult: OCRResult;
  documentTypeHint?: DocumentType;
  filename?: string;
  schema?: Record<string, unknown>;
}

export interface AIProviderConfig {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
}

export interface AIProvider {
  readonly id: string;
  readonly name: string;
  readonly mode: 'api' | 'local-heuristic';
  healthCheck(config?: AIProviderConfig): Promise<HealthStatus>;
  structureDocument(input: StructureInput, config?: AIProviderConfig): Promise<ExtractedDocument>;
}

function fieldSchema(description: string, valueType: string | string[] = 'string') {
  return {
    type: 'object',
    description,
    properties: {
      value: { type: valueType },
      confidence: { type: 'number', minimum: 0, maximum: 1 },
      sourceText: { type: 'string' },
    },
    required: ['value', 'confidence'],
  };
}

const LINE_ITEMS_JSON_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      description: { type: 'string' },
      quantity: { type: 'number' },
      unitPrice: { type: 'number' },
      total: { type: 'number' },
      confidence: { type: 'number', minimum: 0, maximum: 1 },
    },
    required: ['description'],
  },
};

export function getDocumentJsonSchema(documentType: DocumentType): Record<string, unknown> {
  const fieldDefinitions: Record<DocumentType, Record<string, unknown>> = {
    invoice: {
      vendorName: fieldSchema('Supplier or vendor legal name'),
      invoiceNumber: fieldSchema('Unique invoice identifier'),
      invoiceDate: fieldSchema('Invoice issue date (ISO 8601 YYYY-MM-DD preferred)'),
      dueDate: fieldSchema('Payment due date (ISO 8601 YYYY-MM-DD preferred)'),
      customerName: fieldSchema('Billed customer or company name'),
      currency: fieldSchema('3-letter ISO currency code (e.g., USD, EUR)'),
      subtotal: fieldSchema('Subtotal amount before tax', 'number'),
      taxAmount: fieldSchema('Total tax amount', 'number'),
      totalAmount: fieldSchema('Grand total amount due', 'number'),
      paymentTerms: fieldSchema('Payment terms (e.g., Net 30)'),
    },
    receipt: {
      merchantName: fieldSchema('Merchant or store name'),
      receiptNumber: fieldSchema('Receipt or transaction reference number'),
      transactionDate: fieldSchema('Transaction date (ISO 8601 YYYY-MM-DD preferred)'),
      currency: fieldSchema('3-letter ISO currency code'),
      subtotal: fieldSchema('Subtotal before tax', 'number'),
      taxAmount: fieldSchema('Tax amount', 'number'),
      tipAmount: fieldSchema('Tip or gratuity amount', 'number'),
      totalAmount: fieldSchema('Total paid amount', 'number'),
      paymentMethod: fieldSchema('Payment method (e.g., Visa, Cash)'),
    },
    purchase_order: {
      poNumber: fieldSchema('Purchase order number'),
      orderDate: fieldSchema('Order date (ISO 8601 YYYY-MM-DD preferred)'),
      deliveryDate: fieldSchema('Expected delivery date'),
      buyerName: fieldSchema('Buyer organization name'),
      vendorName: fieldSchema('Vendor or supplier name'),
      currency: fieldSchema('3-letter ISO currency code'),
      subtotal: fieldSchema('Order subtotal', 'number'),
      taxAmount: fieldSchema('Order tax amount', 'number'),
      totalAmount: fieldSchema('Order grand total', 'number'),
      shippingAddress: fieldSchema('Shipping destination address'),
    },
    contact: {
      fullName: fieldSchema('Contact full name'),
      company: fieldSchema('Company or organization name'),
      jobTitle: fieldSchema('Job title or role'),
      email: fieldSchema('Email address'),
      phone: fieldSchema('Phone number'),
      website: fieldSchema('Website URL'),
      address: fieldSchema('Physical mailing address'),
    },
    generic: {
      title: fieldSchema('Document title or subject'),
      documentDate: fieldSchema('Primary document date'),
      sender: fieldSchema('Document sender or issuer'),
      recipient: fieldSchema('Document recipient'),
      referenceNumber: fieldSchema('Document reference or ID'),
      summary: fieldSchema('Concise summary of the document content'),
    },
  };

  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: `ExtractedDocument (${documentType})`,
    type: 'object',
    properties: {
      documentType: { type: 'string', const: documentType },
      fields: {
        type: 'object',
        properties: fieldDefinitions[documentType],
        additionalProperties: fieldSchema('Additional extracted field', [
          'string',
          'number',
          'boolean',
          'null',
        ]),
      },
      lineItems: LINE_ITEMS_JSON_SCHEMA,
      overallConfidence: { type: 'number', minimum: 0, maximum: 1 },
      warnings: { type: 'array', items: { type: 'string' } },
      extractedBy: {
        type: 'object',
        properties: {
          mode: { type: 'string', enum: ['mcp_harness', 'api', 'local-heuristic'] },
          actor: { type: 'string' },
        },
        required: ['mode', 'actor'],
      },
    },
    required: ['documentType', 'fields', 'overallConfidence', 'extractedBy'],
  };
}
