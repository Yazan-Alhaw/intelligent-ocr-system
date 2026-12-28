import type { DocumentType } from '@ocr-mvp/core';

export function classifyDocument(
  text: string,
  hint?: DocumentType,
  filename?: string,
): DocumentType {
  if (hint) return hint;

  const lower = text.toLowerCase();
  const fileLower = (filename ?? '').toLowerCase();

  if (
    /\b(purchase\s+order|p\.?o\.?\s*(?:#|no\.?|number)|po\s*#)\b/i.test(lower) ||
    /\b(po|purchase[_-]?order)\b/.test(fileLower)
  ) {
    return 'purchase_order';
  }

  if (
    /\b(receipt|thank\s+you\s+for\s+(?:shopping|your\s+business)|card\s+ending|cash\s+tendered|pos\b|tip|gratuity)\b/i.test(
      lower,
    ) ||
    /\breceipt\b/.test(fileLower)
  ) {
    return 'receipt';
  }

  if (
    /\b(invoice|inv\s*#|bill\s+to|due\s+date|amount\s+due|payment\s+terms)\b/i.test(lower) ||
    /\b(invoice|inv)\b/.test(fileLower)
  ) {
    return 'invoice';
  }

  const hasEmail = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(text);
  const hasPhone = /(?:\+?\d[\d\s().-]{7,}\d)/.test(text);
  const hasFinancialTotal = /\b(total|subtotal|amount\s+due|invoice|receipt)\b/i.test(lower);
  if (
    ((hasEmail && hasPhone) ||
      /\b(business\s+card|contact|job\s+title|direct\s+line|mobile|linkedin)\b/i.test(lower) ||
      /\b(contact|vcard|card)\b/.test(fileLower)) &&
    !hasFinancialTotal
  ) {
    return 'contact';
  }

  return 'generic';
}
