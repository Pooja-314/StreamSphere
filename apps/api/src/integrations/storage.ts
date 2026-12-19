import { createReadStream, promises as fs } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { config } from "../config";
import { AppError } from "../http/errors";
import { faults } from "./faults";

/** Object-storage port. Production would plug in S3/GCS/R2 behind the same interface. */
export interface StorageAdapter {
  readonly name: string;
  put(data: Buffer, ext: string, prefix?: string): Promise<{ key: string; size: number; checksum: string }>;
  absolutePath(key: string): string;
  exists(key: string): Promise<boolean>;
  stream(key: string, range?: { start: number; end: number }): NodeJS.ReadableStream;
  stat(key: string): Promise<{ size: number }>;
  health(): Promise<boolean>;
}

export class LocalStorageAdapter implements StorageAdapter {
  readonly name = "local-filesystem (sandbox)";
  constructor(private root = path.resolve(config.STORAGE_DIR)) {}
  private guard() {
    if (faults.storageOutage) throw new AppError(503, "STORAGE_UNAVAILABLE", "Media storage is unavailable");
  }
  absolutePath(key: string) {
    const p = path.resolve(this.root, key);
    if (!p.startsWith(this.root + path.sep)) throw new AppError(400, "VALIDATION_ERROR", "Invalid storage key"); // path traversal guard
    return p;
  }
  async put(data: Buffer, ext: string, prefix = "uploads") {
    this.guard();
    const key = `${prefix}/${randomUUID()}${ext}`;
    await fs.mkdir(path.dirname(this.absolutePath(key)), { recursive: true });
    await fs.writeFile(this.absolutePath(key), data);
    return { key, size: data.length, checksum: createHash("sha256").update(data).digest("hex") };
  }
  async exists(key: string) {
    this.guard();
    return fs.access(this.absolutePath(key)).then(() => true, () => false);
  }
  async stat(key: string) {
    this.guard();
    return { size: (await fs.stat(this.absolutePath(key))).size };
  }
  stream(key: string, range?: { start: number; end: number }) {
    this.guard();
    return createReadStream(this.absolutePath(key), range);
  }
  async health() {
    if (faults.storageOutage) return false;
    await fs.mkdir(this.root, { recursive: true });
    return true;
  }
}

export const storage: StorageAdapter = new LocalStorageAdapter();
