export interface StoredObject {
  storageKey: string;
  sha256: string;
  bytes: number;
  contentType: string;
}

export interface ObjectStorage {
  put(key: string, data: Uint8Array, contentType: string): Promise<StoredObject>;
  getUrl(key: string): string | null;
  exists(key: string): Promise<boolean>;
  get(key: string): Promise<Uint8Array | null>;
}
