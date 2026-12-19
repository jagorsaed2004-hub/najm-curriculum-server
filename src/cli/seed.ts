import path from "node:path";
import { createDb } from "../infra/db/client.js";
import { acquireDataLock } from "../infra/dataLock.js";
import { LocalFilesystemStorage } from "../infra/storage/local.js";
import { dataPaths } from "./paths.js";
import { seedDemos } from "./seedLib.js";

// Usage: pnpm seed [--dev-media]
async function main() {
  const devMedia = process.argv.includes("--dev-media");
  const paths = dataPaths(process.cwd());
  const lock = acquireDataLock(paths.root, "pnpm seed");
  try {
    const { db, client } = await createDb(paths.pglite);
    const storage = new LocalFilesystemStorage(paths.objects);
    await seedDemos({ db, storage, root: process.cwd(), devMedia, log: (l) => console.log(l) });
    await client.close();
    const rel = path.relative(process.cwd(), paths.root);
    console.log(`seed complete → ${rel.startsWith("..") ? paths.root : rel || "."}`);
  } finally {
    lock.release();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
