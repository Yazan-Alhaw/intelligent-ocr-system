import {
  ExtractedDocumentSchema,
  type ExtractedBy,
  type ExtractedDocument,
} from '@ocr-mvp/core';

export interface ExtractJsonOptions {
  fallbackExtractedBy?: ExtractedBy;
}

/**
 * Strips markdown code fences, extracts the outer JSON object, parses it,
 * and validates/normalizes it against ExtractedDocumentSchema.
 */
export function extractAndValidateJson(
  rawText: string,
  options?: ExtractJsonOptions,
): ExtractedDocument {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('Cannot extract JSON from empty response');
  }

  // Strip optional markdown code fences (e.g. ```json ... ``` or ``` ... ```)
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const unfenced = fenceMatch ? fenceMatch[1].trim() : trimmed;

  // Locate the outermost JSON object
  const firstBrace = unfenced.indexOf('{');
  const lastBrace = unfenced.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace < firstBrace) {
    throw new Error('No JSON object found in AI response');
  }

  const jsonSlice = unfenced.slice(firstBrace, lastBrace + 1);

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonSlice);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Invalid JSON in AI response: ${msg}`);
  }

  if (
    parsed &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed) &&
    options?.fallbackExtractedBy &&
    !('extractedBy' in parsed)
  ) {
    (parsed as Record<string, unknown>).extractedBy = options.fallbackExtractedBy;
  }

  const result = ExtractedDocumentSchema.safeParse(parsed);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
      .join('; ');
    throw new Error(`AI response failed ExtractedDocument validation: ${issues}`);
  }

  return result.data;
}
