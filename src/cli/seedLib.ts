import fs from "node:fs";
import path from "node:path";
import { zipSync } from "fflate";
import { publishPackage, uploadAsset, uploadPackage } from "../api/services/packages.js";
import { DEFAULT_REMOTE_CONFIG } from "../api/config.js";
import type { Db } from "../infra/db/client.js";
import { contentPackages, remoteConfig, tracks } from "../infra/db/schema.js";
import { placeholderPng, placeholderWav } from "../infra/devMedia.js";
import type { ObjectStorage } from "../infra/storage/types.js";
import { eq } from "drizzle-orm";

export const DEMO_CURRICULA = ["ar_kg_demo", "en_case_demo"] as const;
export const DEMO_TRACKS: Record<string, string[]> = { kg1: ["ar_kg_demo"], kg2: ["ar_kg_demo"] };

function zipDir(dir: string): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isFile()) files[name] = new Uint8Array(fs.readFileSync(p));
  }
  return zipSync(files);
}

export interface SeedResult {
  packages: Array<{ curriculum_id: string; package_id: string; media_uploaded: number }>;
}

/** Upload + publish both demos, set tracks and remote config; optionally upload placeholder media for every manifest ID. */
export async function seedDemos(opts: {
  db: Db;
  storage: ObjectStorage;
  root: string;
  devMedia: boolean;
  log?: (line: string) => void;
}): Promise<SeedResult> {
  const { db, storage, root, devMedia } = opts;
  const log = opts.log ?? (() => {});
  await db
    .insert(remoteConfig)
    .values({ id: 1, json: DEFAULT_REMOTE_CONFIG })
    .onConflictDoUpdate({ target: remoteConfig.id, set: { json: DEFAULT_REMOTE_CONFIG } });

  const result: SeedResult = { packages: [] };
  for (const id of DEMO_CURRICULA) {
    const zip = zipDir(path.join(root, "content", id));
    const up = await uploadPackage(db, zip);
    if (up.status !== "valid") {
      throw new Error(`${id} failed validation: ${JSON.stringify(up.report)}`);
    }
    let media = 0;
    if (devMedia) {
      const [row] = await db.select().from(contentPackages).where(eq(contentPackages.id, up.package_id));
      const files = row!.filesJson as { audio: Array<{ id: string }>; images: Array<{ id: string }> };
      for (const a of files.audio) {
        await uploadAsset(db, storage, up.package_id, `${a.id}.wav`, placeholderWav(a.id));
        media++;
      }
      for (const im of files.images) {
        await uploadAsset(db, storage, up.package_id, `${im.id}.png`, placeholderPng(im.id));
        media++;
      }
    }
    await publishPackage(db, up.package_id);
    log(`published ${id} -> ${up.package_id}${devMedia ? ` (+${media} placeholder media files)` : ""}`);
    result.packages.push({ curriculum_id: id, package_id: up.package_id, media_uploaded: media });
  }

  for (const [stage, curriculumIds] of Object.entries(DEMO_TRACKS)) {
    await db
      .insert(tracks)
      .values({ stage, curriculumIds })
      .onConflictDoUpdate({ target: tracks.stage, set: { curriculumIds } });
  }
  return result;
}
