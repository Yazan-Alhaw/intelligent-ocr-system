import zlib from 'node:zlib';

interface PdfObject {
  id: number;
  gen: number;
  header: string;
  stream?: Buffer;
}

function isWhitespace(byte: number): boolean {
  return (
    byte === 0x20 ||
    byte === 0x09 ||
    byte === 0x0a ||
    byte === 0x0d ||
    byte === 0x0c ||
    byte === 0x00
  );
}

function unescapePdfLiteral(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }

    i++;
    if (i >= raw.length) break;
    const next = raw[i];

    switch (next) {
      case 'n':
        out += '\n';
        break;
      case 'r':
        out += '\r';
        break;
      case 't':
        out += '\t';
        break;
      case 'b':
        out += '\b';
        break;
      case 'f':
        out += '\f';
        break;
      case '\\':
        out += '\\';
        break;
      case '(':
        out += '(';
        break;
      case ')':
        out += ')';
        break;
      case '\r':
        if (raw[i + 1] === '\n') i++;
        break;
      case '\n':
        break;
      default: {
        if (next >= '0' && next <= '7') {
          let octal = next;
          if (i + 1 < raw.length && raw[i + 1] >= '0' && raw[i + 1] <= '7') {
            octal += raw[++i];
            if (i + 1 < raw.length && raw[i + 1] >= '0' && raw[i + 1] <= '7') {
              octal += raw[++i];
            }
          }
          out += String.fromCharCode(parseInt(octal, 8));
        } else {
          out += next;
        }
      }
    }
  }
  return out;
}

function decodePdfHexString(hexRaw: string): string {
  const cleaned = hexRaw.replace(/[^0-9a-fA-F]/g, '');
  if (!cleaned) return '';
  const padded = cleaned.length % 2 === 1 ? `${cleaned}0` : cleaned;
  const bytes = Buffer.from(padded, 'hex');

  // UTF-16BE BOM
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    }
    return out;
  }

  return bytes.toString('latin1');
}

function parsePdfObjects(buffer: Buffer): PdfObject[] {
  const objects: PdfObject[] = [];
  const latin1 = buffer.toString('latin1');
  const objHeaderRegex = /(\d+)\s+(\d+)\s+obj\b/g;

  let match: RegExpExecArray | null;
  while ((match = objHeaderRegex.exec(latin1)) !== null) {
    const id = Number(match[1]);
    const gen = Number(match[2]);
    const bodyStart = match.index + match[0].length;
    const endObjIdx = latin1.indexOf('endobj', bodyStart);
    if (endObjIdx === -1) break;

    const streamIdx = latin1.indexOf('stream', bodyStart);
    if (streamIdx !== -1 && streamIdx < endObjIdx) {
      const header = latin1.slice(bodyStart, streamIdx);
      let dataStart = streamIdx + 'stream'.length;
      if (buffer[dataStart] === 0x0d && buffer[dataStart + 1] === 0x0a) {
        dataStart += 2;
      } else if (buffer[dataStart] === 0x0a || buffer[dataStart] === 0x0d) {
        dataStart += 1;
      }

      const endStreamIdx = latin1.lastIndexOf('endstream', endObjIdx);
      if (endStreamIdx !== -1 && endStreamIdx >= dataStart) {
        let dataEnd = endStreamIdx;
        while (
          dataEnd > dataStart &&
          (buffer[dataEnd - 1] === 0x0a || buffer[dataEnd - 1] === 0x0d)
        ) {
          dataEnd--;
        }
        const rawStream = buffer.subarray(dataStart, dataEnd);
        objects.push({ id, gen, header, stream: rawStream });
      } else {
        objects.push({ id, gen, header });
      }
    } else {
      const header = latin1.slice(bodyStart, endObjIdx);
      objects.push({ id, gen, header });
    }

    objHeaderRegex.lastIndex = endObjIdx + 'endobj'.length;
  }

  return objects;
}

function decodeStream(obj: PdfObject): string | null {
  if (!obj.stream) return null;
  const hasFlate = /\/FlateDecode\b/.test(obj.header);
  if (hasFlate) {
    try {
      return zlib.inflateSync(obj.stream).toString('latin1');
    } catch {
      try {
        return zlib.inflateRawSync(obj.stream).toString('latin1');
      } catch {
        return null;
      }
    }
  }
  return obj.stream.toString('latin1');
}

type Token =
  | { type: 'string'; value: string }
  | { type: 'array'; items: Array<{ type: 'string'; value: string } | { type: 'number'; value: number }> }
  | { type: 'number'; value: number }
  | { type: 'op'; value: string };

function tokenizeContentStream(content: string): Token[] {
  const tokens: Token[] = [];
  const len = content.length;
  let i = 0;

  const readLiteralString = (): string => {
    // Assumes content[i] === '('
    i++;
    let depth = 1;
    let raw = '';
    while (i < len && depth > 0) {
      const ch = content[i];
      if (ch === '\\') {
        raw += ch;
        i++;
        if (i < len) {
          raw += content[i];
          i++;
        }
        continue;
      }
      if (ch === '(') {
        depth++;
        raw += ch;
        i++;
        continue;
      }
      if (ch === ')') {
        depth--;
        if (depth === 0) {
          i++;
          break;
        }
        raw += ch;
        i++;
        continue;
      }
      raw += ch;
      i++;
    }
    return unescapePdfLiteral(raw);
  };

  const readHexString = (): string => {
    // Assumes content[i] === '<'
    i++;
    const start = i;
    while (i < len && content[i] !== '>') i++;
    const hex = content.slice(start, i);
    if (i < len && content[i] === '>') i++;
    return decodePdfHexString(hex);
  };

  while (i < len) {
    const code = content.charCodeAt(i);
    if (isWhitespace(code)) {
      i++;
      continue;
    }

    const ch = content[i];

    // Comment
    if (ch === '%') {
      while (i < len && content[i] !== '\n' && content[i] !== '\r') i++;
      continue;
    }

    // Literal string
    if (ch === '(') {
      tokens.push({ type: 'string', value: readLiteralString() });
      continue;
    }

    // Dictionary << ... >> or Hex string <...>
    if (ch === '<') {
      if (content[i + 1] === '<') {
        i += 2;
        continue;
      }
      tokens.push({ type: 'string', value: readHexString() });
      continue;
    }

    if (ch === '>' && content[i + 1] === '>') {
      i += 2;
      continue;
    }

    // Array [ ... ]
    if (ch === '[') {
      i++;
      const items: Array<{ type: 'string'; value: string } | { type: 'number'; value: number }> = [];
      while (i < len) {
        while (i < len && isWhitespace(content.charCodeAt(i))) i++;
        if (i >= len) break;
        if (content[i] === ']') {
          i++;
          break;
        }
        if (content[i] === '(') {
          items.push({ type: 'string', value: readLiteralString() });
        } else if (content[i] === '<' && content[i + 1] !== '<') {
          items.push({ type: 'string', value: readHexString() });
        } else {
          const start = i;
          while (
            i < len &&
            !isWhitespace(content.charCodeAt(i)) &&
            content[i] !== ']' &&
            content[i] !== '(' &&
            content[i] !== '<'
          ) {
            i++;
          }
          const word = content.slice(start, i);
          const num = Number(word);
          if (!Number.isNaN(num)) {
            items.push({ type: 'number', value: num });
          }
        }
      }
      tokens.push({ type: 'array', items });
      continue;
    }

    // Name /Foo
    if (ch === '/') {
      i++;
      while (
        i < len &&
        !isWhitespace(content.charCodeAt(i)) &&
        !'()<>[]{}/%'.includes(content[i])
      ) {
        i++;
      }
      continue;
    }

    // Single-quote / double-quote operators
    if (ch === "'" || ch === '"') {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }

    // Number or operator word
    const start = i;
    while (
      i < len &&
      !isWhitespace(content.charCodeAt(i)) &&
      !'()<>[]{}/%\'"'.includes(content[i])
    ) {
      i++;
    }
    const word = content.slice(start, i);
    if (!word) {
      i++;
      continue;
    }

    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(word)) {
      tokens.push({ type: 'number', value: Number(word) });
    } else {
      tokens.push({ type: 'op', value: word });
    }
  }

  return tokens;
}

function extractTextFromContentStream(content: string): string {
  const tokens = tokenizeContentStream(content);
  const lines: string[] = [];
  let currentLine = '';
  let lastTmY: number | null = null;
  const operands: Token[] = [];

  const flushLine = (): void => {
    const trimmed = currentLine.trim();
    if (trimmed) {
      lines.push(trimmed);
    }
    currentLine = '';
  };

  const appendText = (text: string): void => {
    if (!text) return;
    currentLine += text;
  };

  for (const token of tokens) {
    if (token.type !== 'op') {
      operands.push(token);
      continue;
    }

    const op = token.value;
    switch (op) {
      case 'BT': {
        lastTmY = null;
        break;
      }
      case 'ET': {
        flushLine();
        lastTmY = null;
        break;
      }
      case 'T*': {
        flushLine();
        break;
      }
      case 'Td':
      case 'TD': {
        if (operands.length >= 2) {
          const tyTok = operands[operands.length - 1];
          const txTok = operands[operands.length - 2];
          const ty = tyTok.type === 'number' ? tyTok.value : 0;
          const tx = txTok.type === 'number' ? txTok.value : 0;
          if (Math.abs(ty) > 0.5) {
            flushLine();
          } else if (Math.abs(tx) > 2 && currentLine.length > 0 && !currentLine.endsWith(' ')) {
            currentLine += ' ';
          }
        }
        break;
      }
      case 'Tm': {
        if (operands.length >= 6) {
          const yTok = operands[operands.length - 1];
          const y = yTok.type === 'number' ? yTok.value : null;
          if (y !== null) {
            if (lastTmY !== null && Math.abs(y - lastTmY) > 1) {
              flushLine();
            } else if (lastTmY !== null && currentLine.length > 0 && !currentLine.endsWith(' ')) {
              currentLine += ' ';
            }
            lastTmY = y;
          }
        }
        break;
      }
      case 'Tj': {
        const strTok = operands[operands.length - 1];
        if (strTok && strTok.type === 'string') {
          appendText(strTok.value);
        }
        break;
      }
      case 'TJ': {
        const arrTok = operands[operands.length - 1];
        if (arrTok && arrTok.type === 'array') {
          let piece = '';
          for (const item of arrTok.items) {
            if (item.type === 'string') {
              piece += item.value;
            } else if (item.type === 'number' && item.value < -120) {
              if (!piece.endsWith(' ')) {
                piece += ' ';
              }
            }
          }
          appendText(piece);
        }
        break;
      }
      case "'":
      case '"': {
        flushLine();
        const strTok = operands[operands.length - 1];
        if (strTok && strTok.type === 'string') {
          appendText(strTok.value);
        }
        break;
      }
      default:
        break;
    }

    operands.length = 0;
  }

  flushLine();
  return lines.join('\n').trim();
}

export function extractFallbackPrintableText(buffer: Buffer): string {
  const text = buffer.toString('latin1');
  const matches = text.match(/[\x20-\x7E]{4,}/g) ?? [];
  const structural = /^(%PDF-|%%EOF|xref|trailer|startxref|\d+\s+\d+\s+obj|endobj|stream|endstream|\/[A-Za-z0-9]+|<<|>>|\d{10}\s+\d{5}\s+[nf])$/;
  const filtered = matches
    .map((m) => m.trim())
    .filter((m) => m.length >= 4 && !structural.test(m) && !m.startsWith('/'));
  return filtered.join('\n').trim();
}

export interface PdfBufferAnalysis {
  pageTexts: string[];
  hasEmbeddedImages: boolean;
  hasTextLayer: boolean;
}

/**
 * Parses a PDF buffer's objects and content streams (including FlateDecode)
 * to extract per-page text and detect embedded images.
 */
export function analyzePdfBuffer(inputBuffer: Uint8Array): PdfBufferAnalysis {
  const buffer = Buffer.isBuffer(inputBuffer) ? inputBuffer : Buffer.from(inputBuffer);
  const latin1 = buffer.toString('latin1');
  const objects = parsePdfObjects(buffer);
  const objectById = new Map<number, PdfObject>();
  for (const obj of objects) {
    objectById.set(obj.id, obj);
  }

  const hasEmbeddedImages =
    /\/Subtype\s*\/Image\b/.test(latin1) ||
    objects.some((obj) => /\/Subtype\s*\/Image\b|\/Image\b/.test(obj.header));

  // Identify /Type /Page objects and their /Contents references
  const pageObjects = objects.filter(
    (obj) => /\/Type\s*\/Page\b/.test(obj.header) && !/\/Type\s*\/Pages\b/.test(obj.header),
  );

  const pageTexts: string[] = [];
  const consumedStreamIds = new Set<number>();

  for (const pageObj of pageObjects) {
    const contentIds: number[] = [];
    const arrayMatch = pageObj.header.match(/\/Contents\s*\[([^\]]+)\]/);
    if (arrayMatch) {
      const refRegex = /(\d+)\s+\d+\s+R/g;
      let refMatch: RegExpExecArray | null;
      while ((refMatch = refRegex.exec(arrayMatch[1])) !== null) {
        contentIds.push(Number(refMatch[1]));
      }
    } else {
      const singleMatch = pageObj.header.match(/\/Contents\s+(\d+)\s+\d+\s+R/);
      if (singleMatch) {
        contentIds.push(Number(singleMatch[1]));
      }
    }

    const chunks: string[] = [];
    for (const cid of contentIds) {
      consumedStreamIds.add(cid);
      const streamObj = objectById.get(cid);
      if (!streamObj) continue;
      const decoded = decodeStream(streamObj);
      if (!decoded) continue;
      const extracted = extractTextFromContentStream(decoded);
      if (extracted) chunks.push(extracted);
    }

    if (chunks.length > 0) {
      pageTexts.push(chunks.join('\n'));
    }
  }

  // If no page-mapped text was found, extract from all stream objects directly
  if (pageTexts.length === 0) {
    for (const obj of objects) {
      if (!obj.stream || consumedStreamIds.has(obj.id)) continue;
      const decoded = decodeStream(obj);
      if (!decoded) continue;
      const extracted = extractTextFromContentStream(decoded);
      if (extracted) {
        pageTexts.push(extracted);
      }
    }
  }

  const nonWhitespaceChars = pageTexts.join('').replace(/\s+/g, '').length;
  const hasTextLayer = nonWhitespaceChars >= 10;

  return {
    pageTexts,
    hasEmbeddedImages,
    hasTextLayer,
  };
}
