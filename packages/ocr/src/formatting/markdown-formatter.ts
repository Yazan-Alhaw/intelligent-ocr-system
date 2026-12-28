import type { OCRBlock, OCRPage } from '@ocr-mvp/core';

function normalizeText(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function formatBlock(block: OCRBlock): string {
  const clean = normalizeText(block.text);
  if (!clean) return '';

  switch (block.blockType) {
    case 'heading':
      return clean.startsWith('#') ? clean : `### ${clean}`;
    case 'table':
      return clean;
    case 'paragraph':
    case 'line':
    case 'word':
    default:
      return clean;
  }
}

function formatPageBody(page: OCRPage): string {
  if (page.blocks && page.blocks.length > 0) {
    const parts: string[] = [];
    let currentLineGroup: string[] = [];

    const flushLineGroup = (): void => {
      if (currentLineGroup.length > 0) {
        parts.push(currentLineGroup.join('\n'));
        currentLineGroup = [];
      }
    };

    for (const block of page.blocks) {
      const formatted = formatBlock(block);
      if (!formatted) continue;

      if (block.blockType === 'line' || block.blockType === 'word') {
        currentLineGroup.push(formatted);
      } else {
        flushLineGroup();
        parts.push(formatted);
      }
    }
    flushLineGroup();

    const joined = parts.join('\n\n').trim();
    if (joined) return joined;
  }

  return normalizeText(page.text);
}

/**
 * Converts extracted OCR pages and blocks into clean, LLM-friendly Markdown.
 */
export function formatPagesAsMarkdown(pages: OCRPage[], title?: string): string {
  const sections: string[] = [];

  if (title && title.trim()) {
    sections.push(`# ${title.trim()}`);
  }

  const showPageHeaders = pages.length > 1;

  for (const page of pages) {
    const body = formatPageBody(page);
    if (!body) continue;

    if (showPageHeaders) {
      sections.push(`## Page ${page.pageNumber}\n\n${body}`);
    } else {
      sections.push(body);
    }
  }

  return sections.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}
