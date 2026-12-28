import fs from 'node:fs/promises';
import path from 'node:path';
import { NotFoundError } from '../errors.js';

export interface FileStorage {
  save(id: string, filename: string, buffer: Buffer): Promise<string>;
  read(filePath: string): Promise<Buffer>;
}

function sanitizeStorageFilename(filename: string): string {
  const base = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, '_');
  return base || 'document.bin';
}

export class LocalFileStorage implements FileStorage {
  constructor(private readonly uploadsDir: string) {}

  async save(id: string, filename: string, buffer: Buffer): Promise<string> {
    await fs.mkdir(this.uploadsDir, { recursive: true });
    const safeName = sanitizeStorageFilename(filename);
    const filePath = path.join(this.uploadsDir, `${id}-${safeName}`);
    await fs.writeFile(filePath, buffer);
    return filePath;
  }

  async read(filePath: string): Promise<Buffer> {
    return fs.readFile(filePath);
  }
}

export class InMemoryFileStorage implements FileStorage {
  private readonly files = new Map<string, Buffer>();

  async save(id: string, filename: string, buffer: Buffer): Promise<string> {
    const safeName = sanitizeStorageFilename(filename);
    const virtualPath = `memory://${id}-${safeName}`;
    this.files.set(virtualPath, Buffer.from(buffer));
    return virtualPath;
  }

  async read(filePath: string): Promise<Buffer> {
    const found = this.files.get(filePath);
    if (!found) {
      throw new NotFoundError(`File "${filePath}" not found in InMemoryFileStorage`);
    }
    return Buffer.from(found);
  }

  has(filePath: string): boolean {
    return this.files.has(filePath);
  }

  size(): number {
    return this.files.size;
  }
}
