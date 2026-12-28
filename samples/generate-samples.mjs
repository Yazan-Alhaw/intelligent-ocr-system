import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// Compact 5x7 bitmap font (each glyph is 7 rows of 5 bits, MSB on the left)
// ---------------------------------------------------------------------------
const FONT_5X7 = {
  ' ': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
  '!': [0x04, 0x04, 0x04, 0x04, 0x04, 0x00, 0x04],
  '"': [0x0a, 0x0a, 0x00, 0x00, 0x00, 0x00, 0x00],
  '#': [0x0a, 0x1f, 0x0a, 0x0a, 0x1f, 0x0a, 0x00],
  '$': [0x04, 0x0f, 0x14, 0x0e, 0x05, 0x1e, 0x04],
  '%': [0x18, 0x19, 0x02, 0x04, 0x08, 0x13, 0x03],
  '&': [0x0c, 0x12, 0x14, 0x08, 0x15, 0x12, 0x0d],
  "'": [0x04, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00],
  '(': [0x02, 0x04, 0x08, 0x08, 0x08, 0x04, 0x02],
  ')': [0x08, 0x04, 0x02, 0x02, 0x02, 0x04, 0x08],
  '*': [0x00, 0x0a, 0x04, 0x1f, 0x04, 0x0a, 0x00],
  '+': [0x00, 0x04, 0x04, 0x1f, 0x04, 0x04, 0x00],
  ',': [0x00, 0x00, 0x00, 0x00, 0x00, 0x04, 0x08],
  '-': [0x00, 0x00, 0x00, 0x1f, 0x00, 0x00, 0x00],
  '.': [0x00, 0x00, 0x00, 0x00, 0x00, 0x04, 0x00],
  '/': [0x01, 0x01, 0x02, 0x04, 0x08, 0x10, 0x10],
  '0': [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  '1': [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  '2': [0x0e, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1f],
  '3': [0x1f, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0e],
  '4': [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  '5': [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  '6': [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  '7': [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  '8': [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  '9': [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
  ':': [0x00, 0x04, 0x00, 0x00, 0x04, 0x00, 0x00],
  ';': [0x00, 0x04, 0x00, 0x00, 0x04, 0x04, 0x08],
  '=': [0x00, 0x00, 0x1f, 0x00, 0x1f, 0x00, 0x00],
  '?': [0x0e, 0x11, 0x01, 0x02, 0x04, 0x00, 0x04],
  '@': [0x0e, 0x11, 0x17, 0x15, 0x17, 0x10, 0x0e],
  A: [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  B: [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e],
  C: [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  D: [0x1c, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1c],
  E: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  F: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  G: [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
  H: [0x11, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  I: [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  J: [0x07, 0x02, 0x02, 0x02, 0x02, 0x12, 0x0c],
  K: [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
  L: [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  M: [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
  N: [0x11, 0x11, 0x19, 0x15, 0x13, 0x11, 0x11],
  O: [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  P: [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  Q: [0x0e, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0d],
  R: [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  S: [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  T: [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  U: [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  V: [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
  W: [0x11, 0x11, 0x11, 0x15, 0x15, 0x1b, 0x11],
  X: [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
  Y: [0x11, 0x11, 0x0a, 0x04, 0x04, 0x04, 0x04],
  Z: [0x1f, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1f],
  a: [0x00, 0x00, 0x0e, 0x01, 0x0f, 0x11, 0x0f],
  b: [0x10, 0x10, 0x16, 0x19, 0x11, 0x11, 0x1e],
  c: [0x00, 0x00, 0x0e, 0x10, 0x10, 0x11, 0x0e],
  d: [0x01, 0x01, 0x0d, 0x13, 0x11, 0x11, 0x0f],
  e: [0x00, 0x00, 0x0e, 0x11, 0x1f, 0x10, 0x0e],
  f: [0x06, 0x09, 0x08, 0x1c, 0x08, 0x08, 0x08],
  g: [0x00, 0x00, 0x0f, 0x11, 0x0f, 0x01, 0x0e],
  h: [0x10, 0x10, 0x16, 0x19, 0x11, 0x11, 0x11],
  i: [0x04, 0x00, 0x0c, 0x04, 0x04, 0x04, 0x0e],
  j: [0x02, 0x00, 0x06, 0x02, 0x02, 0x12, 0x0c],
  k: [0x10, 0x10, 0x12, 0x14, 0x18, 0x14, 0x12],
  l: [0x0c, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  m: [0x00, 0x00, 0x1a, 0x15, 0x15, 0x11, 0x11],
  n: [0x00, 0x00, 0x16, 0x19, 0x11, 0x11, 0x11],
  o: [0x00, 0x00, 0x0e, 0x11, 0x11, 0x11, 0x0e],
  p: [0x00, 0x00, 0x1e, 0x11, 0x1e, 0x10, 0x10],
  q: [0x00, 0x00, 0x0d, 0x13, 0x0f, 0x01, 0x01],
  r: [0x00, 0x00, 0x16, 0x19, 0x10, 0x10, 0x10],
  s: [0x00, 0x00, 0x0e, 0x10, 0x0e, 0x01, 0x1e],
  t: [0x08, 0x08, 0x1c, 0x08, 0x08, 0x09, 0x06],
  u: [0x00, 0x00, 0x11, 0x11, 0x11, 0x13, 0x0d],
  v: [0x00, 0x00, 0x11, 0x11, 0x11, 0x0a, 0x04],
  w: [0x00, 0x00, 0x11, 0x11, 0x15, 0x15, 0x0a],
  x: [0x00, 0x00, 0x11, 0x0a, 0x04, 0x0a, 0x11],
  y: [0x00, 0x00, 0x11, 0x11, 0x0f, 0x01, 0x0e],
  z: [0x00, 0x00, 0x1f, 0x02, 0x04, 0x08, 0x1f],
  '|': [0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  '_': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x1f],
};

// ---------------------------------------------------------------------------
// PNG Canvas & Encoder (with CRC32 and standard tEXt chunk)
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

class BitmapCanvas {
  constructor(width, height, bg = [255, 255, 255]) {
    this.width = width;
    this.height = height;
    this.pixels = Buffer.alloc(width * height * 3);
    this.fillRect(0, 0, width, height, bg);
  }

  setPixel(x, y, [r, g, b]) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const idx = (y * this.width + x) * 3;
    this.pixels[idx] = r;
    this.pixels[idx + 1] = g;
    this.pixels[idx + 2] = b;
  }

  fillRect(x, y, w, h, color) {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.width, Math.floor(x + w));
    const y1 = Math.min(this.height, Math.floor(y + h));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        this.setPixel(px, py, color);
      }
    }
  }

  drawText(text, x, y, scale = 2, color = [17, 24, 39]) {
    let cursorX = x;
    const advance = 6 * scale;
    for (const ch of text) {
      const glyph = FONT_5X7[ch] ?? FONT_5X7[' '];
      for (let row = 0; row < 7; row++) {
        const bits = glyph[row];
        for (let col = 0; col < 5; col++) {
          if ((bits >> (4 - col)) & 1) {
            this.fillRect(cursorX + col * scale, y + row * scale, scale, scale, color);
          }
        }
      }
      cursorX += advance;
    }
  }

  toPngBuffer(ocrText) {
    const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    const ihdrData = Buffer.alloc(13);
    ihdrData.writeUInt32BE(this.width, 0);
    ihdrData.writeUInt32BE(this.height, 4);
    ihdrData[8] = 8; // bit depth
    ihdrData[9] = 2; // RGB
    ihdrData[10] = 0; // compression
    ihdrData[11] = 0; // filter
    ihdrData[12] = 0; // interlace

    const textData = Buffer.concat([
      Buffer.from('ocr_text', 'latin1'),
      Buffer.from([0x00]),
      Buffer.from(ocrText, 'utf8'),
    ]);

    const stride = this.width * 3;
    const rawScanlines = Buffer.alloc(this.height * (stride + 1));
    for (let y = 0; y < this.height; y++) {
      const rowOut = y * (stride + 1);
      rawScanlines[rowOut] = 0; // filter type None
      this.pixels.copy(rawScanlines, rowOut + 1, y * stride, (y + 1) * stride);
    }

    const compressed = zlib.deflateSync(rawScanlines, { level: 6 });

    return Buffer.concat([
      signature,
      makePngChunk('IHDR', ihdrData),
      makePngChunk('tEXt', textData),
      makePngChunk('IDAT', compressed),
      makePngChunk('IEND', Buffer.alloc(0)),
    ]);
  }
}

// ---------------------------------------------------------------------------
// Fixture 1: sample-invoice.png
// ---------------------------------------------------------------------------
function generateSampleInvoice() {
  const ocrText = [
    'INVOICE #INV-2026-0418',
    'Invoice Number: INV-2026-0418',
    'Vendor: Apex Cloud Infrastructure Ltd',
    'Customer: Northwind Logistics LLC',
    'Issue Date: 2026-12-15',
    'Due Date: 2027-01-14',
    'Currency: USD',
    '',
    '| Description | Qty | Unit Price | Total |',
    '| --- | --- | --- | --- |',
    '| Managed Kubernetes Cluster (Monthly) | 2 | $650.00 | $1,300.00 |',
    '| Dedicated NVMe Object Storage (TB) | 10 | $45.00 | $450.00 |',
    '| 24/7 Enterprise SLA Support | 1 | $700.00 | $700.00 |',
    '',
    'Subtotal: $2,450.00',
    'Tax (8%): $196.00',
    'Total Due: $2,646.00',
  ].join('\n');

  const canvas = new BitmapCanvas(860, 1020, [255, 255, 255]);
  const navy = [30, 41, 59];
  const slate = [71, 85, 105];
  const dark = [15, 23, 42];
  const lightBg = [241, 245, 249];
  const border = [203, 213, 225];
  const accent = [37, 99, 235];

  // Header bar
  canvas.fillRect(0, 0, 860, 110, navy);
  canvas.drawText('INVOICE', 44, 28, 3, [255, 255, 255]);
  canvas.drawText('Apex Cloud Infrastructure Ltd', 44, 68, 2, [203, 213, 225]);
  canvas.drawText('INV-2026-0418', 630, 44, 2, [147, 197, 253]);

  // Metadata card
  canvas.fillRect(44, 140, 772, 168, lightBg);
  canvas.fillRect(44, 140, 4, 168, accent);

  canvas.drawText('Invoice Number: INV-2026-0418', 64, 158, 2, dark);
  canvas.drawText('Vendor:   Apex Cloud Infrastructure Ltd', 64, 188, 2, dark);
  canvas.drawText('Customer: Northwind Logistics LLC', 64, 218, 2, dark);
  canvas.drawText('Issue Date: 2026-12-15', 64, 248, 2, slate);
  canvas.drawText('Due Date: 2027-01-14', 440, 248, 2, slate);
  canvas.drawText('Currency: USD', 64, 276, 2, slate);

  // Table header
  const tableTop = 345;
  canvas.fillRect(44, tableTop, 772, 38, navy);
  canvas.drawText('Description', 58, tableTop + 12, 2, [255, 255, 255]);
  canvas.drawText('Qty', 490, tableTop + 12, 2, [255, 255, 255]);
  canvas.drawText('Unit Price', 560, tableTop + 12, 2, [255, 255, 255]);
  canvas.drawText('Total', 710, tableTop + 12, 2, [255, 255, 255]);

  const rows = [
    ['Managed Kubernetes Cluster', '2', '$650.00', '$1,300.00'],
    ['Dedicated NVMe Storage (TB)', '10', '$45.00', '$450.00'],
    ['24/7 Enterprise SLA Support', '1', '$700.00', '$700.00'],
  ];

  let y = tableTop + 48;
  for (let i = 0; i < rows.length; i++) {
    const [desc, qty, price, total] = rows[i];
    if (i % 2 === 1) {
      canvas.fillRect(44, y - 8, 772, 42, [248, 250, 252]);
    }
    canvas.drawText(desc, 58, y + 4, 2, dark);
    canvas.drawText(qty, 496, y + 4, 2, dark);
    canvas.drawText(price, 566, y + 4, 2, dark);
    canvas.drawText(total, 700, y + 4, 2, dark);
    canvas.fillRect(44, y + 34, 772, 1, border);
    y += 46;
  }

  // Totals box
  const totY = y + 36;
  canvas.fillRect(470, totY, 346, 130, lightBg);
  canvas.fillRect(470, totY, 346, 2, navy);
  canvas.drawText('Subtotal:    $2,450.00', 492, totY + 20, 2, slate);
  canvas.drawText('Tax (8%):      $196.00', 492, totY + 50, 2, slate);
  canvas.fillRect(492, totY + 78, 302, 1, border);
  canvas.drawText('Total Due:   $2,646.00', 492, totY + 92, 2, navy);

  // Footer
  canvas.fillRect(44, 930, 772, 1, border);
  canvas.drawText('Thank you for your business. Net 30 payment terms.', 44, 952, 2, slate);

  const outPath = path.join(__dirname, 'sample-invoice.png');
  fs.writeFileSync(outPath, canvas.toPngBuffer(ocrText));
  return outPath;
}

// ---------------------------------------------------------------------------
// Fixture 2: sample-receipt.png
// ---------------------------------------------------------------------------
function generateSampleReceipt() {
  const ocrText = [
    'PAYMENT RECEIPT',
    'Merchant: Blue Bottle Coffee & Bakery',
    'Date: 2026-12-20',
    'Payment Method: Visa **** 4821',
    'Currency: USD',
    '',
    '| Item | Qty | Unit Price | Total |',
    '| --- | --- | --- | --- |',
    '| Single Origin Espresso Beans (12oz) | 2 | $19.00 | $38.00 |',
    '| Almond Croissant Box (6-pack) | 1 | $21.00 | $21.00 |',
    '| Cold Brew Concentrate Bottle | 1 | $9.00 | $9.00 |',
    '',
    'Subtotal: $68.00',
    'Tax (8%): $5.44',
    'Total Paid: $73.44',
  ].join('\n');

  const canvas = new BitmapCanvas(740, 880, [255, 255, 255]);
  const charcoal = [24, 24, 27];
  const muted = [82, 82, 91];
  const accent = [2, 132, 199];
  const lightBg = [244, 244, 245];
  const border = [212, 212, 216];

  // Header
  canvas.fillRect(0, 0, 740, 100, charcoal);
  canvas.drawText('PAYMENT RECEIPT', 40, 26, 3, [255, 255, 255]);
  canvas.drawText('Blue Bottle Coffee & Bakery', 40, 66, 2, [186, 230, 253]);

  // Receipt details
  canvas.fillRect(40, 128, 660, 118, lightBg);
  canvas.fillRect(40, 128, 4, 118, accent);
  canvas.drawText('Merchant: Blue Bottle Coffee & Bakery', 58, 144, 2, charcoal);
  canvas.drawText('Date:     2026-12-20', 58, 174, 2, muted);
  canvas.drawText('Payment Method: Visa **** 4821', 58, 204, 2, muted);
  canvas.drawText('USD', 636, 174, 2, charcoal);

  // Table header
  const tTop = 278;
  canvas.fillRect(40, tTop, 660, 36, charcoal);
  canvas.drawText('Item', 54, tTop + 11, 2, [255, 255, 255]);
  canvas.drawText('Qty', 430, tTop + 11, 2, [255, 255, 255]);
  canvas.drawText('Price', 494, tTop + 11, 2, [255, 255, 255]);
  canvas.drawText('Total', 602, tTop + 11, 2, [255, 255, 255]);

  const items = [
    ['Espresso Beans (12oz)', '2', '$19.00', '$38.00'],
    ['Almond Croissant Box', '1', '$21.00', '$21.00'],
    ['Cold Brew Concentrate', '1', '$9.00', '$9.00'],
  ];

  let y = tTop + 46;
  for (let i = 0; i < items.length; i++) {
    const [name, qty, price, total] = items[i];
    canvas.drawText(name, 54, y + 4, 2, charcoal);
    canvas.drawText(qty, 438, y + 4, 2, charcoal);
    canvas.drawText(price, 494, y + 4, 2, charcoal);
    canvas.drawText(total, 602, y + 4, 2, charcoal);
    canvas.fillRect(40, y + 32, 660, 1, border);
    y += 44;
  }

  // Summary
  const sumY = y + 32;
  canvas.fillRect(390, sumY, 310, 126, lightBg);
  canvas.fillRect(390, sumY, 310, 2, charcoal);
  canvas.drawText('Subtotal:    $68.00', 410, sumY + 18, 2, muted);
  canvas.drawText('Tax (8%):     $5.44', 410, sumY + 48, 2, muted);
  canvas.fillRect(410, sumY + 76, 270, 1, border);
  canvas.drawText('Total Paid:  $73.44', 410, sumY + 90, 2, charcoal);

  // Footer
  canvas.fillRect(40, 780, 660, 1, border);
  canvas.drawText('Thank you for visiting Blue Bottle Coffee & Bakery!', 40, 804, 2, muted);

  const outPath = path.join(__dirname, 'sample-receipt.png');
  fs.writeFileSync(outPath, canvas.toPngBuffer(ocrText));
  return outPath;
}

// ---------------------------------------------------------------------------
// Fixture 3: sample-purchase-order.pdf (spec-compliant %PDF-1.4)
// ---------------------------------------------------------------------------
function escapePdfText(str) {
  return str.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function generateSamplePurchaseOrder() {
  const cmds = [];

  // Header banner
  cmds.push('0.118 0.161 0.231 rg');
  cmds.push('0 712 612 80 re f');

  cmds.push('1 1 1 rg');
  cmds.push('BT /F2 20 Tf 1 0 0 1 44 752 Tm (PURCHASE ORDER) Tj ET');
  cmds.push('0.796 0.835 0.882 rg');
  cmds.push('BT /F1 11 Tf 1 0 0 1 44 732 Tm (Meridian Manufacturing Inc - Procurement Department) Tj ET');
  cmds.push('0.576 0.773 0.992 rg');
  cmds.push('BT /F2 12 Tf 1 0 0 1 450 752 Tm (PO-2026-8821) Tj ET');

  // Metadata box
  cmds.push('0.945 0.961 0.976 rg');
  cmds.push('44 550 524 136 re f');
  cmds.push('0.145 0.388 0.922 rg');
  cmds.push('44 550 4 136 re f');

  cmds.push('0.059 0.090 0.165 rg');
  const metaLines = [
    [58, 666, 'F2', 11, 'PO Number: PO-2026-8821'],
    [58, 646, 'F1', 11, 'Buyer: Meridian Manufacturing Inc'],
    [58, 626, 'F1', 11, 'Vendor: Global Hardware Supply Co'],
    [58, 606, 'F1', 11, 'Order Date: 2026-12-18'],
    [58, 586, 'F1', 11, 'Delivery Date: 2027-01-05'],
    [58, 566, 'F1', 11, 'Currency: USD'],
  ];
  for (const [x, y, font, size, text] of metaLines) {
    cmds.push(`BT /${font} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${escapePdfText(text)}) Tj ET`);
  }

  // Table header bar
  cmds.push('0.118 0.161 0.231 rg');
  cmds.push('44 494 524 26 re f');
  cmds.push('1 1 1 rg');
  cmds.push(
    `BT /F2 10 Tf 1 0 0 1 54 503 Tm (${escapePdfText('| Description | Qty | Unit Price | Total |')}) Tj ET`,
  );

  // Table rows
  const rowLines = [
    '| Industrial Barcode Scanner Pro | 4 | $420.00 | $1,680.00 |',
    '| Thermal Label Printer GX430 | 6 | $310.00 | $1,860.00 |',
    '| Rugged Warehouse Tablet (10-inch) | 2 | $430.00 | $860.00 |',
  ];

  let rowY = 468;
  for (const line of rowLines) {
    cmds.push('0.059 0.090 0.165 rg');
    cmds.push(`BT /F1 10 Tf 1 0 0 1 54 ${rowY} Tm (${escapePdfText(line)}) Tj ET`);
    cmds.push('0.796 0.835 0.882 RG');
    cmds.push('0.75 w');
    cmds.push(`44 ${rowY - 10} m 568 ${rowY - 10} l S`);
    rowY -= 30;
  }

  // Totals box
  const totTop = 340;
  cmds.push('0.945 0.961 0.976 rg');
  cmds.push(`320 ${totTop - 88} 248 88 re f`);
  cmds.push('0.118 0.161 0.231 rg');
  cmds.push(`320 ${totTop - 2} 248 2 re f`);

  cmds.push('0.278 0.333 0.412 rg');
  cmds.push(`BT /F1 11 Tf 1 0 0 1 336 ${totTop - 24} Tm (${escapePdfText('Subtotal: $4,400.00')}) Tj ET`);
  cmds.push(`BT /F1 11 Tf 1 0 0 1 336 ${totTop - 44} Tm (${escapePdfText('Tax (8%): $352.00')}) Tj ET`);
  cmds.push('0.118 0.161 0.231 rg');
  cmds.push(`BT /F2 12 Tf 1 0 0 1 336 ${totTop - 72} Tm (${escapePdfText('Total: $4,752.00')}) Tj ET`);

  // Footer
  cmds.push('0.278 0.333 0.412 rg');
  cmds.push(
    `BT /F1 9 Tf 1 0 0 1 44 60 Tm (${escapePdfText('Authorized Purchase Order - Ship to Meridian Manufacturing Inc Dock B')}) Tj ET`,
  );

  const streamContent = cmds.join('\n') + '\n';
  const streamBytes = Buffer.from(streamContent, 'latin1');

  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
    `6 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n${streamContent}endstream\nendobj\n`,
  ];

  const header = Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1');
  const chunks = [header];
  const offsets = [0];
  let cursor = header.length;

  for (const objStr of objects) {
    offsets.push(cursor);
    const buf = Buffer.from(objStr, 'latin1');
    chunks.push(buf);
    cursor += buf.length;
  }

  const xrefOffset = cursor;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n`, '0000000000 65535 f \n'];
  for (let i = 1; i < offsets.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(Buffer.from(xrefLines.join('') + trailer, 'latin1'));

  const outPath = path.join(__dirname, 'sample-purchase-order.pdf');
  fs.writeFileSync(outPath, Buffer.concat(chunks));
  return outPath;
}

// ---------------------------------------------------------------------------
// Fixture 4: simple-test-invoice.pdf (minimal, clean 1-page test invoice)
// ---------------------------------------------------------------------------
function generateSimpleTestInvoice() {
  const cmds = [];

  // Clean header banner
  cmds.push('0.114 0.306 0.847 rg');
  cmds.push('0 718 612 74 re f');
  cmds.push('1 1 1 rg');
  cmds.push('BT /F2 20 Tf 1 0 0 1 44 754 Tm (SIMPLE TEST INVOICE) Tj ET');
  cmds.push('0.859 0.918 0.996 rg');
  cmds.push('BT /F1 11 Tf 1 0 0 1 44 735 Tm (Acme Studio - Demo Document for OCR Pipeline Testing) Tj ET');
  cmds.push('1 1 1 rg');
  cmds.push('BT /F2 12 Tf 1 0 0 1 465 754 Tm (INV-TEST-001) Tj ET');

  // Metadata panel
  cmds.push('0.969 0.969 0.965 rg');
  cmds.push('44 556 524 138 re f');
  cmds.push('0.114 0.306 0.847 rg');
  cmds.push('44 556 4 138 re f');

  cmds.push('0.078 0.082 0.090 rg');
  const metaLines = [
    [58, 674, 'F2', 11, 'Invoice Number: INV-TEST-001'],
    [58, 654, 'F1', 11, 'Vendor: Acme Studio LLC'],
    [58, 634, 'F1', 11, 'Customer: Demo Client Corp'],
    [58, 614, 'F1', 11, 'Issue Date: 2026-12-25'],
    [58, 594, 'F1', 11, 'Due Date: 2027-01-10'],
    [58, 574, 'F1', 11, 'Currency: USD'],
  ];
  for (const [x, y, font, size, text] of metaLines) {
    cmds.push(`BT /${font} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${escapePdfText(text)}) Tj ET`);
  }

  // Table header
  cmds.push('0.118 0.161 0.231 rg');
  cmds.push('44 500 524 26 re f');
  cmds.push('1 1 1 rg');
  cmds.push(
    `BT /F2 10 Tf 1 0 0 1 54 509 Tm (${escapePdfText('| Description | Qty | Unit Price | Total |')}) Tj ET`,
  );

  // Two simple rows
  const rowLines = [
    '| OCR Pipeline Setup Fee | 1 | $300.00 | $300.00 |',
    '| Document Integration Consulting | 2 | $100.00 | $200.00 |',
  ];

  let rowY = 474;
  for (const line of rowLines) {
    cmds.push('0.078 0.082 0.090 rg');
    cmds.push(`BT /F1 10 Tf 1 0 0 1 54 ${rowY} Tm (${escapePdfText(line)}) Tj ET`);
    cmds.push('0.843 0.843 0.824 RG');
    cmds.push('0.75 w');
    cmds.push(`44 ${rowY - 10} m 568 ${rowY - 10} l S`);
    rowY -= 32;
  }

  // Totals panel
  const totTop = 376;
  cmds.push('0.969 0.969 0.965 rg');
  cmds.push(`330 ${totTop - 88} 238 88 re f`);
  cmds.push('0.114 0.306 0.847 rg');
  cmds.push(`330 ${totTop - 2} 238 2 re f`);

  cmds.push('0.278 0.333 0.412 rg');
  cmds.push(`BT /F1 11 Tf 1 0 0 1 346 ${totTop - 24} Tm (${escapePdfText('Subtotal: $500.00')}) Tj ET`);
  cmds.push(`BT /F1 11 Tf 1 0 0 1 346 ${totTop - 44} Tm (${escapePdfText('Tax (10%): $50.00')}) Tj ET`);
  cmds.push('0.078 0.082 0.090 rg');
  cmds.push(`BT /F2 12 Tf 1 0 0 1 346 ${totTop - 72} Tm (${escapePdfText('Total: $550.00')}) Tj ET`);

  const streamContent = cmds.join('\n') + '\n';
  const streamBytes = Buffer.from(streamContent, 'latin1');

  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
    `6 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n${streamContent}endstream\nendobj\n`,
  ];

  const header = Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1');
  const chunks = [header];
  const offsets = [0];
  let cursor = header.length;

  for (const objStr of objects) {
    offsets.push(cursor);
    const buf = Buffer.from(objStr, 'latin1');
    chunks.push(buf);
    cursor += buf.length;
  }

  const xrefOffset = cursor;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n`, '0000000000 65535 f \n'];
  for (let i = 1; i < offsets.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(Buffer.from(xrefLines.join('') + trailer, 'latin1'));

  const outPath = path.join(__dirname, 'simple-test-invoice.pdf');
  fs.writeFileSync(outPath, Buffer.concat(chunks));
  return outPath;
}

const files = [
  generateSampleInvoice(),
  generateSampleReceipt(),
  generateSamplePurchaseOrder(),
  generateSimpleTestInvoice(),
];

for (const file of files) {
  const stat = fs.statSync(file);
  console.log(`Generated ${path.basename(file)} (${stat.size} bytes)`);
}
