import { eq } from "drizzle-orm";
import { unzipSync, strFromU8 } from "fflate";
import { parsePackageFiles } from "../../domain/content/loader.js";
import { validatePackage } from "../../domain/content/validator.js";
import { normalizeZipEntries } from "../../domain/content/zip.js";
import { indexPackage, type RawPackageInput } from "../../domain/content/loader.js";
import type { LoadedPackage, PackageFiles } from "../../domain/contracts/content.js";
import type { Db } from "../../infra/db/client.js";
import { assets, contentPackages, curriculumLive } from "../../infra/db/schema.js";
import type { ObjectStorage } from "../../infra/storage/types.js";
import { contentAddressedKey } from "../../infra/storage/local.js";
import { newId } from "../auth.js";
import { ApiError } from "../errors.js";

const REQUIRED = [
  "manifest.json",
  "skills.json",
  "planet_map.json",
  "items.json",
  "exercises.json",
  "audio_manifest.csv",
  "image_manifest.csv",
] as const;

export function parseZipPackage(buf: Uint8Array): PackageFiles {
  const unzipped = unzipSync(buf);
  const entries: Record<string, string> = {};
  for (const [name, data] of Object.entries(unzipped)) {
    if (name.endsWith("/")) continue;
    entries[name] = strFromU8(data);
  }
  const files = normalizeZipEntries(entries);
  const input = {} as RawPackageInput;
  for (const name of REQUIRED) {
    if (!files[name]) throw new ApiError(422, "validation_failed", `missing ${name}`);
    (input as unknown as Record<string, string>)[name] = files[name]!;
  }
  if (files["report.md"]) input["report.md"] = files["report.md"];
  return parsePackageFiles(input);
}

export async function uploadPackage(db: Db, zip: Uint8Array) {
  let files: PackageFiles;
  try {
    files = parseZipPackage(zip);
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(422, "validation_failed", e instanceof Error ? e.message : "bad zip");
  }
  const report = validatePackage(files);
  const id = newId();
  const status = report.ok ? "valid" : "invalid";
  await db.insert(contentPackages).values({
    id,
    curriculumId: files.manifest.curriculum_id,
    version: files.manifest.version,
    status,
    reportJson: { ok: report.ok, summary: report.summary, errors: report.errors, warnings: report.warnings },
    filesJson: files,
  });
  return {
    package_id: id,
    status,
    report: { ok: report.ok, summary: report.summary, errors: report.errors, warnings: report.warnings },
  };
}

export async function publishPackage(db: Db, packageId: string) {
  const [row] = await db.select().from(contentPackages).where(eq(contentPackages.id, packageId));
  if (!row) throw new ApiError(404, "not_found", "package not found");
  if (row.status !== "valid" && row.status !== "published") {
    throw new ApiError(422, "validation_failed", "package is not valid");
  }
  await db.update(contentPackages).set({ status: "published" }).where(eq(contentPackages.id, packageId));
  await db
    .insert(curriculumLive)
    .values({ curriculumId: row.curriculumId, packageId })
    .onConflictDoUpdate({
      target: curriculumLive.curriculumId,
      set: { packageId },
    });
  return { curriculum_id: row.curriculumId, package_id: packageId, version: row.version };
}

export async function rollbackCurriculum(db: Db, curriculumId: string, version: string) {
  const rows = await db.select().from(contentPackages).where(eq(contentPackages.curriculumId, curriculumId));
  const target = rows.find((r) => r.version === version && (r.status === "valid" || r.status === "published" || r.status === "archived"));
  if (!target) throw new ApiError(404, "not_found", "version not found");
  await db.update(contentPackages).set({ status: "published" }).where(eq(contentPackages.id, target.id));
  await db
    .insert(curriculumLive)
    .values({ curriculumId, packageId: target.id })
    .onConflictDoUpdate({ target: curriculumLive.curriculumId, set: { packageId: target.id } });
  return { curriculum_id: curriculumId, package_id: target.id, version: target.version };
}

export async function loadLivePackage(db: Db, curriculumId: string): Promise<{ packageId: string; pkg: LoadedPackage; files: PackageFiles } | null> {
  const [live] = await db.select().from(curriculumLive).where(eq(curriculumLive.curriculumId, curriculumId));
  if (!live) return null;
  const [row] = await db.select().from(contentPackages).where(eq(contentPackages.id, live.packageId));
  if (!row) return null;
  const files = row.filesJson as PackageFiles;
  return { packageId: row.id, pkg: indexPackage(files), files };
}

export async function uploadAsset(
  db: Db,
  storage: ObjectStorage,
  packageId: string,
  filename: string,
  data: Uint8Array,
) {
  const [row] = await db.select().from(contentPackages).where(eq(contentPackages.id, packageId));
  if (!row) throw new ApiError(404, "not_found", "package not found");
  const m = filename.match(/^(.+)\.(wav|ogg|mp3|png)$/i);
  if (!m) throw new ApiError(422, "validation_failed", "filename must be <asset_id>.(wav|ogg|mp3|png)");
  const assetId = m[1]!;
  const ext = m[2]!.toLowerCase();
  const kind = ext === "png" ? "image" : "audio";
  const filesForCheck = row.filesJson as PackageFiles;
  const known =
    kind === "image"
      ? filesForCheck.images.some((i) => i.id === assetId)
      : filesForCheck.audio.some((a) => a.id === assetId);
  if (!known) {
    throw new ApiError(422, "validation_failed", `${assetId} is not a ${kind} ID in this package's manifest`);
  }
  const crypto = await import("node:crypto");
  const sha = crypto.createHash("sha256").update(data).digest("hex");
  const key = contentAddressedKey(kind, sha, ext);
  const stored = await storage.put(key, data, kind === "image" ? "image/png" : `audio/${ext}`);
  const files = row.filesJson as PackageFiles;
  const text = kind === "audio" ? files.audio.find((a) => a.id === assetId)?.text : undefined;
  await db
    .insert(assets)
    .values({
      assetId,
      packageId,
      kind,
      storageKey: stored.storageKey,
      sha256: stored.sha256,
      bytes: stored.bytes,
      text: text ?? null,
    })
    .onConflictDoUpdate({
      target: [assets.assetId, assets.packageId],
      set: {
        storageKey: stored.storageKey,
        sha256: stored.sha256,
        bytes: stored.bytes,
        text: text ?? null,
        kind,
      },
    });
  return { asset_id: assetId, sha256: stored.sha256, bytes: stored.bytes };
}

export async function missingAssets(db: Db, packageId: string) {
  const [row] = await db.select().from(contentPackages).where(eq(contentPackages.id, packageId));
  if (!row) throw new ApiError(404, "not_found", "package not found");
  const files = row.filesJson as PackageFiles;
  const uploaded = await db.select().from(assets).where(eq(assets.packageId, packageId));
  const have = new Set(uploaded.filter((a) => a.storageKey).map((a) => a.assetId));
  const missing = [
    ...files.audio.map((a) => a.id).filter((id) => !have.has(id)),
    ...files.images.map((a) => a.id).filter((id) => !have.has(id)),
  ];
  return { missing };
}

export async function assetLookupForPackage(db: Db, storage: ObjectStorage, packageId: string) {
  const rows = await db.select().from(assets).where(eq(assets.packageId, packageId));
  const map = new Map(rows.map((r) => [r.assetId, r]));
  return (id: string, kind: "audio" | "image") => {
    const row = map.get(id);
    if (!row?.storageKey) return { url: null, sha256: null, bytes: 0, text: row?.text ?? "" };
    return {
      url: storage.getUrl(row.storageKey),
      sha256: row.sha256,
      bytes: row.bytes,
      text: row.text ?? "",
    };
  };
}
