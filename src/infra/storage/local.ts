import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { ObjectStorage, StoredObject } from "./types.js";

export class LocalFilesystemStorage implements ObjectStorage {
  constructor(
    private readonly root: string,
    private readonly publicBase: string | null = null,
  ) {}

  async put(key: string, data: Uint8Array, contentType: string): Promise<StoredObject> {
    const sha256 = crypto.createHash("sha256").update(data).digest("hex");
    const full = path.join(this.root, key);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, data);
    return { storageKey: key, sha256, bytes: data.byteLength, contentType };
  }

  getUrl(key: string): string | null {
    if (!this.publicBase) return null;
    return `${this.publicBase.replace(/\/$/, "")}/${key}`;
  }

  async exists(key: string): Promise<boolean> {
    try {
      await fs.access(path.join(this.root, key));
      return true;
    } catch {
      return false;
    }
  }

  async get(key: string): Promise<Uint8Array | null> {
    try {
      const buf = await fs.readFile(path.join(this.root, key));
      return new Uint8Array(buf);
    } catch {
      return null;
    }
  }
}

/** Content-addressed key: a/<sha>.ext or i/<sha>.png */
export function contentAddressedKey(kind: "audio" | "image", sha256: string, ext: string): string {
  const prefix = kind === "audio" ? "a" : "i";
  return `${prefix}/${sha256}.${ext.replace(/^\./, "")}`;
}
