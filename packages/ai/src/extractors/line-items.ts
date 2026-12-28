import type { LineItem } from '@ocr-mvp/core';
import { cleanLine, parseAmount } from './field-extractors.js';

export function extractLineItems(rawLines: string[]): LineItem[] {
  const items: LineItem[] = [];

  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;

    // 1. Markdown pipe-separated table rows: | Desc | Qty | Unit Price | Total |
    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      const cells = trimmed
        .slice(1, -1)
        .split('|')
        .map((c) => cleanLine(c));

      // Skip separator rows (|---|---|) and header rows
      if (cells.every((c) => /^[-:]+$/.test(c) || c === '')) continue;
      if (
        cells.some((c) =>
          /^(description|item|service|qty|quantity|unit\s*price|price|amount|total)$/i.test(c),
        )
      ) {
        continue;
      }

      if (cells.length >= 2) {
        const description = cells[0];
        if (!description) continue;
        const numericCells = cells
          .slice(1)
          .map((c) => parseAmount(c))
          .filter((n): n is number => n !== undefined);

        if (numericCells.length >= 3) {
          items.push({
            description,
            quantity: numericCells[0],
            unitPrice: numericCells[1],
            total: numericCells[numericCells.length - 1],
            confidence: 0.85,
          });
          continue;
        } else if (numericCells.length === 2) {
          items.push({
            description,
            quantity: numericCells[0],
            total: numericCells[1],
            confidence: 0.8,
          });
          continue;
        } else if (numericCells.length === 1) {
          items.push({
            description,
            total: numericCells[0],
            confidence: 0.75,
          });
          continue;
        }
      }
    }

    // 2. Spaced/aligned tabular rows: "Widget A   2   $25.00   $50.00"
    const spacedMatch = cleanLine(trimmed).match(
      /^(.+?)\s{2,}(\d+(?:\.\d+)?)\s{2,}(?:[$€£]?\s*[\d,]+(?:\.\d{1,2})?)\s{2,}(?:[$€£]?\s*([\d,]+(?:\.\d{1,2})?))$/,
    );
    if (spacedMatch) {
      const description = spacedMatch[1].trim();
      if (/^(description|item|subtotal|tax|total|grand\s+total)/i.test(description)) continue;
      const quantity = Number(spacedMatch[2]);
      const total = parseAmount(spacedMatch[3]);
      // Re-extract unitPrice from the middle group
      const parts = cleanLine(trimmed).split(/\s{2,}/);
      const unitPrice = parts.length >= 3 ? parseAmount(parts[parts.length - 2]) : undefined;
      items.push({
        description,
        quantity: Number.isFinite(quantity) ? quantity : undefined,
        unitPrice,
        total,
        confidence: 0.8,
      });
      continue;
    }

    // 3. Inline "2x Item Name @ $10.00 = $20.00" or "2 x Item Name $20.00"
    const inlineQtyMatch = cleanLine(trimmed).match(
      /^(\d+(?:\.\d+)?)\s*x\s+(.+?)\s+(?:@\s*[$€£]?\s*([\d,]+(?:\.\d{1,2})?)\s*(?:=|\s)\s*)?[$€£]\s*([\d,]+(?:\.\d{1,2})?)$/i,
    );
    if (inlineQtyMatch) {
      items.push({
        description: inlineQtyMatch[2].trim(),
        quantity: Number(inlineQtyMatch[1]),
        unitPrice: inlineQtyMatch[3] ? parseAmount(inlineQtyMatch[3]) : undefined,
        total: parseAmount(inlineQtyMatch[4]),
        confidence: 0.78,
      });
    }
  }

  return items;
}
