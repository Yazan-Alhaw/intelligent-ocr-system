import {
  ExtractedDocumentSchema,
  type AIProvider,
  type ExtractedDocument,
  type HealthStatus,
  type StructureInput,
} from '@ocr-mvp/core';
import { classifyDocument } from '../extractors/classifier.js';
import {
  EXPECTED_FIELDS,
  cleanLine,
  extractFieldsForType,
} from '../extractors/field-extractors.js';
import { extractLineItems } from '../extractors/line-items.js';

export class HeuristicRuleAIProvider implements AIProvider {
  readonly id = 'heuristic';
  readonly name = 'Offline Heuristic Extractor';
  readonly mode = 'local-heuristic' as const;

  async healthCheck(): Promise<HealthStatus> {
    return {
      ok: true,
      details: 'Offline rule-based extractor ready',
    };
  }

  async structureDocument(input: StructureInput): Promise<ExtractedDocument> {
    const text = input.ocrResult.markdown || input.ocrResult.rawText || '';
    const rawLines = text.split(/\r?\n/);
    const lines = rawLines.map(cleanLine).filter((l) => l.length > 0);

    const documentType = classifyDocument(text, input.documentTypeHint, input.filename);
    const fields = extractFieldsForType(documentType, lines, rawLines, text);
    const lineItems = documentType === 'contact' ? [] : extractLineItems(rawLines);

    const warnings: string[] = [];
    for (const expected of EXPECTED_FIELDS[documentType]) {
      if (!(expected in fields)) {
        warnings.push(`Missing expected field: ${expected}`);
      }
    }

    const confidences = Object.values(fields).map((f) => f.confidence);
    const overallConfidence =
      confidences.length > 0
        ? Number(
            (confidences.reduce((sum, c) => sum + c, 0) / confidences.length).toFixed(3),
          )
        : 0.35;

    return ExtractedDocumentSchema.parse({
      documentType,
      fields,
      lineItems,
      overallConfidence: Math.min(1, Math.max(0, overallConfidence)),
      warnings,
      extractedBy: {
        mode: 'local-heuristic',
        actor: 'heuristic',
      },
    });
  }
}
