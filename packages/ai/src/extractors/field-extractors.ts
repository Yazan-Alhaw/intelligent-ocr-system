import type { DocumentType, ExtractedField } from '@ocr-mvp/core';

export type FieldMap = Record<string, ExtractedField>;

export const EXPECTED_FIELDS: Record<DocumentType, readonly string[]> = {
  invoice: ['invoiceNumber', 'vendorName', 'invoiceDate', 'totalAmount'],
  receipt: ['merchantName', 'transactionDate', 'totalAmount'],
  purchase_order: ['poNumber', 'vendorName', 'orderDate', 'totalAmount'],
  contact: ['fullName', 'email', 'phone'],
  generic: ['title'],
};

export function cleanLine(line: string): string {
  return line
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/^#+\s*/, '')
    .trim();
}

export function parseAmount(raw: string): number | undefined {
  const cleaned = raw.replace(/[^0-9.,-]/g, '').trim();
  if (!cleaned) return undefined;
  // Handle 1,234.56 vs 1234.56
  const normalized = cleaned.replace(/,/g, '');
  const num = Number(normalized);
  return Number.isFinite(num) ? num : undefined;
}

function detectCurrency(text: string): { code: string; sourceText: string } | undefined {
  const codeMatch = text.match(/\b(USD|EUR|GBP|CAD|AUD|JPY|CHF|INR|AED|SAR)\b/i);
  if (codeMatch) {
    return { code: codeMatch[1].toUpperCase(), sourceText: codeMatch[0] };
  }
  if (text.includes('$')) return { code: 'USD', sourceText: '$' };
  if (text.includes('€')) return { code: 'EUR', sourceText: '€' };
  if (text.includes('£')) return { code: 'GBP', sourceText: '£' };
  if (text.includes('¥')) return { code: 'JPY', sourceText: '¥' };
  return undefined;
}

function matchLabeledValue(
  lines: string[],
  labelPatterns: RegExp[],
): { value: string; sourceText: string } | undefined {
  for (const line of lines) {
    for (const pattern of labelPatterns) {
      const m = line.match(pattern);
      if (m && m[1]) {
        const value = m[1].trim();
        if (value) {
          return { value, sourceText: line };
        }
      }
    }
  }
  return undefined;
}

function matchLabeledAmount(
  lines: string[],
  labelPatterns: RegExp[],
): { value: number; sourceText: string } | undefined {
  const match = matchLabeledValue(lines, labelPatterns);
  if (!match) return undefined;
  const num = parseAmount(match.value);
  if (num === undefined) return undefined;
  return { value: num, sourceText: match.sourceText };
}

function extractFirstHeadingOrLine(
  rawLines: string[],
): { value: string; sourceText: string } | undefined {
  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (/^[-=*_|]+$/.test(trimmed)) continue;
    const cleaned = cleanLine(trimmed);
    if (!cleaned) continue;
    // Skip lines that are clearly document type headers alone
    if (/^(invoice|receipt|purchase\s+order|tax\s+invoice|bill)$/i.test(cleaned)) {
      continue;
    }
    return { value: cleaned, sourceText: trimmed };
  }
  return undefined;
}

function setField(
  fields: FieldMap,
  key: string,
  match: { value: unknown; sourceText?: string } | undefined,
  confidence: number,
): void {
  if (!match || match.value === undefined || match.value === '') return;
  fields[key] = {
    value: match.value,
    confidence,
    ...(match.sourceText ? { sourceText: match.sourceText } : {}),
  };
}

function extractInvoiceFields(lines: string[], rawLines: string[], fullText: string): FieldMap {
  const fields: FieldMap = {};

  setField(
    fields,
    'invoiceNumber',
    matchLabeledValue(lines, [
      /^(?:invoice\s*(?:#|no\.?|number)|inv\s*(?:#|no\.?))\s*[:\-]?\s*(.+)$/i,
    ]),
    0.92,
  );
  setField(
    fields,
    'vendorName',
    matchLabeledValue(lines, [/^(?:vendor|supplier|from|seller)\s*[:\-]\s*(.+)$/i]) ??
      extractFirstHeadingOrLine(rawLines),
    lines.some((l) => /^(?:vendor|supplier|from|seller)\s*[:\-]/i.test(l)) ? 0.9 : 0.72,
  );
  setField(
    fields,
    'customerName',
    matchLabeledValue(lines, [/^(?:bill\s*to|customer|client|billed\s*to|to)\s*[:\-]\s*(.+)$/i]),
    0.88,
  );
  setField(
    fields,
    'invoiceDate',
    matchLabeledValue(lines, [
      /^(?:issue\s*date|invoice\s*date|date\s*issued|date)\s*[:\-]\s*(.+)$/i,
    ]),
    0.88,
  );
  setField(
    fields,
    'dueDate',
    matchLabeledValue(lines, [/^(?:due\s*date|payment\s*due(?:\s*date)?)\s*[:\-]\s*(.+)$/i]),
    0.88,
  );
  setField(
    fields,
    'paymentTerms',
    matchLabeledValue(lines, [/^(?:payment\s*terms|terms)\s*[:\-]\s*(.+)$/i]),
    0.86,
  );

  const currency = detectCurrency(fullText);
  if (currency) {
    setField(fields, 'currency', { value: currency.code, sourceText: currency.sourceText }, 0.9);
  }

  setField(
    fields,
    'subtotal',
    matchLabeledAmount(lines, [/^(?:sub\s*-?\s*total)\s*[:\-]?\s*(.+)$/i]),
    0.9,
  );
  setField(
    fields,
    'taxAmount',
    matchLabeledAmount(lines, [/^(?:tax|vat|gst|sales\s*tax)(?:\s*\([^)]*\))?\s*[:\-]?\s*(.+)$/i]),
    0.88,
  );
  setField(
    fields,
    'totalAmount',
    matchLabeledAmount(lines, [
      /^(?:grand\s*total|total\s*due|amount\s*due|balance\s*due|total)\s*[:\-]?\s*(.+)$/i,
    ]),
    0.93,
  );

  return fields;
}

function extractReceiptFields(lines: string[], rawLines: string[], fullText: string): FieldMap {
  const fields: FieldMap = {};

  setField(
    fields,
    'merchantName',
    matchLabeledValue(lines, [/^(?:merchant|store|vendor|shop)\s*[:\-]\s*(.+)$/i]) ??
      extractFirstHeadingOrLine(rawLines),
    lines.some((l) => /^(?:merchant|store|vendor|shop)\s*[:\-]/i.test(l)) ? 0.9 : 0.74,
  );
  setField(
    fields,
    'receiptNumber',
    matchLabeledValue(lines, [
      /^(?:receipt\s*(?:#|no\.?|number)|trans(?:action)?\s*(?:#|no\.?|id))\s*[:\-]?\s*(.+)$/i,
    ]),
    0.9,
  );
  setField(
    fields,
    'transactionDate',
    matchLabeledValue(lines, [/^(?:date|transaction\s*date|time)\s*[:\-]\s*(.+)$/i]),
    0.88,
  );
  setField(
    fields,
    'paymentMethod',
    matchLabeledValue(lines, [
      /^(?:payment\s*method|paid\s*(?:by|via|with)|tender|card)\s*[:\-]\s*(.+)$/i,
    ]),
    0.86,
  );

  const currency = detectCurrency(fullText);
  if (currency) {
    setField(fields, 'currency', { value: currency.code, sourceText: currency.sourceText }, 0.9);
  }

  setField(
    fields,
    'subtotal',
    matchLabeledAmount(lines, [/^(?:sub\s*-?\s*total)\s*[:\-]?\s*(.+)$/i]),
    0.89,
  );
  setField(
    fields,
    'taxAmount',
    matchLabeledAmount(lines, [/^(?:tax|vat|gst|sales\s*tax)(?:\s*\([^)]*\))?\s*[:\-]?\s*(.+)$/i]),
    0.88,
  );
  setField(
    fields,
    'tipAmount',
    matchLabeledAmount(lines, [/^(?:tip|gratuity)\s*[:\-]?\s*(.+)$/i]),
    0.86,
  );
  setField(
    fields,
    'totalAmount',
    matchLabeledAmount(lines, [
      /^(?:grand\s*total|amount\s*paid|total\s*paid|total)\s*[:\-]?\s*(.+)$/i,
    ]),
    0.92,
  );

  return fields;
}

function extractPurchaseOrderFields(
  lines: string[],
  _rawLines: string[],
  fullText: string,
): FieldMap {
  const fields: FieldMap = {};

  setField(
    fields,
    'poNumber',
    matchLabeledValue(lines, [
      /^(?:p\.?o\.?\s*(?:#|no\.?|number)|purchase\s*order\s*(?:#|no\.?|number)?)\s*[:\-]?\s*(.+)$/i,
    ]),
    0.92,
  );
  setField(
    fields,
    'buyerName',
    matchLabeledValue(lines, [/^(?:buyer|ordered\s*by|bill\s*to|company)\s*[:\-]\s*(.+)$/i]),
    0.87,
  );
  setField(
    fields,
    'vendorName',
    matchLabeledValue(lines, [/^(?:vendor|supplier|to)\s*[:\-]\s*(.+)$/i]),
    0.87,
  );
  setField(
    fields,
    'orderDate',
    matchLabeledValue(lines, [/^(?:order\s*date|po\s*date|date)\s*[:\-]\s*(.+)$/i]),
    0.88,
  );
  setField(
    fields,
    'deliveryDate',
    matchLabeledValue(lines, [
      /^(?:delivery\s*date|expected\s*delivery(?:\s*date)?|ship\s*date|required\s*by)\s*[:\-]\s*(.+)$/i,
    ]),
    0.86,
  );
  setField(
    fields,
    'shippingAddress',
    matchLabeledValue(lines, [/^(?:ship\s*to|shipping\s*address|deliver\s*to)\s*[:\-]\s*(.+)$/i]),
    0.85,
  );

  const currency = detectCurrency(fullText);
  if (currency) {
    setField(fields, 'currency', { value: currency.code, sourceText: currency.sourceText }, 0.9);
  }

  setField(
    fields,
    'subtotal',
    matchLabeledAmount(lines, [/^(?:sub\s*-?\s*total)\s*[:\-]?\s*(.+)$/i]),
    0.89,
  );
  setField(
    fields,
    'taxAmount',
    matchLabeledAmount(lines, [/^(?:tax|vat|gst|sales\s*tax)(?:\s*\([^)]*\))?\s*[:\-]?\s*(.+)$/i]),
    0.88,
  );
  setField(
    fields,
    'totalAmount',
    matchLabeledAmount(lines, [/^(?:grand\s*total|order\s*total|total)\s*[:\-]?\s*(.+)$/i]),
    0.92,
  );

  return fields;
}

function extractContactFields(lines: string[], rawLines: string[], fullText: string): FieldMap {
  const fields: FieldMap = {};

  const emailMatch = fullText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  if (emailMatch) {
    setField(fields, 'email', { value: emailMatch[0], sourceText: emailMatch[0] }, 0.96);
  }

  const phoneLabeled = matchLabeledValue(lines, [
    /^(?:phone|tel|telephone|mobile|cell|direct)\s*[:\-]\s*(.+)$/i,
  ]);
  if (phoneLabeled) {
    setField(fields, 'phone', phoneLabeled, 0.92);
  } else {
    const phoneMatch = fullText.match(/(?:\+?\d[\d\s().-]{7,}\d)/);
    if (phoneMatch) {
      setField(fields, 'phone', { value: phoneMatch[0].trim(), sourceText: phoneMatch[0] }, 0.82);
    }
  }

  setField(
    fields,
    'fullName',
    matchLabeledValue(lines, [/^(?:name|full\s*name|contact)\s*[:\-]\s*(.+)$/i]) ??
      extractFirstHeadingOrLine(rawLines),
    lines.some((l) => /^(?:name|full\s*name|contact)\s*[:\-]/i.test(l)) ? 0.92 : 0.74,
  );
  setField(
    fields,
    'company',
    matchLabeledValue(lines, [/^(?:company|organization|org)\s*[:\-]\s*(.+)$/i]),
    0.88,
  );
  setField(
    fields,
    'jobTitle',
    matchLabeledValue(lines, [/^(?:title|job\s*title|role|position)\s*[:\-]\s*(.+)$/i]),
    0.87,
  );
  setField(
    fields,
    'website',
    matchLabeledValue(lines, [/^(?:website|web|url)\s*[:\-]\s*(.+)$/i]),
    0.88,
  );
  setField(
    fields,
    'address',
    matchLabeledValue(lines, [/^(?:address|location)\s*[:\-]\s*(.+)$/i]),
    0.84,
  );

  return fields;
}

function extractGenericFields(lines: string[], rawLines: string[]): FieldMap {
  const fields: FieldMap = {};
  setField(fields, 'title', extractFirstHeadingOrLine(rawLines), 0.72);
  setField(
    fields,
    'documentDate',
    matchLabeledValue(lines, [/^(?:date|document\s*date)\s*[:\-]\s*(.+)$/i]),
    0.85,
  );
  setField(
    fields,
    'sender',
    matchLabeledValue(lines, [/^(?:from|sender|issued\s*by)\s*[:\-]\s*(.+)$/i]),
    0.84,
  );
  setField(
    fields,
    'recipient',
    matchLabeledValue(lines, [/^(?:to|recipient|attn)\s*[:\-]\s*(.+)$/i]),
    0.84,
  );
  setField(
    fields,
    'referenceNumber',
    matchLabeledValue(lines, [/^(?:ref|reference|id|number)\s*[:\-]\s*(.+)$/i]),
    0.84,
  );
  if (lines.length > 0) {
    const summary = lines.slice(0, 3).join(' ').slice(0, 240);
    setField(fields, 'summary', { value: summary, sourceText: summary }, 0.65);
  }
  return fields;
}

type FieldExtractor = (lines: string[], rawLines: string[], fullText: string) => FieldMap;

const FIELD_EXTRACTORS: Record<DocumentType, FieldExtractor> = {
  invoice: extractInvoiceFields,
  receipt: extractReceiptFields,
  purchase_order: extractPurchaseOrderFields,
  contact: extractContactFields,
  generic: extractGenericFields,
};

export function extractFieldsForType(
  documentType: DocumentType,
  lines: string[],
  rawLines: string[],
  fullText: string,
): FieldMap {
  return FIELD_EXTRACTORS[documentType](lines, rawLines, fullText);
}
