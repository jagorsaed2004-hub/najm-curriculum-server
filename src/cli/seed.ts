import fs from "node:fs";
import path from "node:path";
import { zipSync } from "fflate";
import { eq } from "drizzle-orm";
import { publishPackage, uploadPackage } from "../api/services/packages.js";
import { DEFAULT_REMOTE_CONFIG } from "../api/config.js";
import { createDb } from "../infra/db/client.js";
import { remoteConfig, tracks } from "../infra/db/schema.js";

function zipDir(dir: string): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isFile()) files[name] = new Uint8Array(fs.readFileSync(p));
  }
  return zipSync(files);
}

async function main() {
  const root = process.cwd();
  const dataDir = path.join(root, ".data", "pglite");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(path.join(root, ".data", "assets"), { recursive: true });
  const { db } = await createDb(dataDir);
  await db
    .insert(remoteConfig)
    .values({ id: 1, json: DEFAULT_REMOTE_CONFIG })
    .onConflictDoUpdate({ target: remoteConfig.id, set: { json: DEFAULT_REMOTE_CONFIG } });

  for (const id of ["ar_kg_demo", "en_case_demo"]) {
    const zip = zipDir(path.join(root, "content", id));
    const up = await uploadPackage(db, zip);
    if (up.status !== "valid") {
      console.error(up);
      process.exit(1);
    }
    await publishPackage(db, up.package_id);
    console.log(`published ${id} -> ${up.package_id}`);
  }

  for (const [stage, curriculumIds] of Object.entries({
    kg1: ["ar_kg_demo"],
    kg2: ["ar_kg_demo"],
  })) {
    await db
      .insert(tracks)
      .values({ stage, curriculumIds })
      .onConflictDoUpdate({ target: tracks.stage, set: { curriculumIds } });
  }

  console.log("seed complete");
  // keep process for PGlite flush
  void eq;
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
