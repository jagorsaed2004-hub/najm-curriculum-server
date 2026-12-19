import os from "node:os";
import { buildApp } from "../api/app.js";
import { CONTRACT_VERSION } from "../api/config.js";
import { createDb } from "../infra/db/client.js";
import { acquireDataLock } from "../infra/dataLock.js";
import { LocalFilesystemStorage } from "../infra/storage/local.js";
import { dataPaths } from "./paths.js";

// Usage: pnpm dev   (env: HOST, PORT, PUBLIC_BASE_URL, ADMIN_TOKEN, NAJM_DATA_DIR)
// Local development server only (brief §8: no public deploy in Phase 1).

function lanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) if (a.family === "IPv4" && !a.internal) out.push(a.address);
  }
  return out;
}

async function main() {
  const host = process.env["HOST"] ?? "0.0.0.0";
  const port = Number(process.env["PORT"] ?? 8787);
  const adminToken = process.env["ADMIN_TOKEN"] ?? "dev-admin-token";
  const paths = dataPaths(process.cwd());

  // Asset URLs go inside packs, so they must be reachable from whatever device plays them.
  // "localhost" would point a phone or emulator at itself; the PC's LAN IP works for the Editor,
  // a phone on the same Wi-Fi and the Android emulator alike. Override with PUBLIC_BASE_URL.
  const lan = lanAddresses();
  const publicHost = host === "0.0.0.0" ? (lan[0] ?? "127.0.0.1") : host;
  const publicBase = process.env["PUBLIC_BASE_URL"] ?? `http://${publicHost}:${port}/files`;

  const lock = acquireDataLock(paths.root, "pnpm dev");
  const { db, client } = await createDb(paths.pglite);
  const storage = new LocalFilesystemStorage(paths.objects, publicBase);
  const app = await buildApp({ db, storage, adminToken, serveFiles: true });

  // One line per request. Never bodies, never tokens (brief §5).
  app.addHook("onResponse", async (req, reply) => {
    const ms = reply.elapsedTime.toFixed(0);
    const url = req.url.split("?")[0];
    console.log(`${new Date().toISOString()} ${req.method} ${url} ${reply.statusCode} ${ms}ms`);
  });

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    console.log(`\n${signal} → shutting down`);
    try {
      await app.close();
      await client.close();
    } finally {
      lock.release();
      process.exit(0);
    }
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await app.listen({ host, port });
  console.log(`Najm curriculum server (contract ${CONTRACT_VERSION}) listening on ${host}:${port}`);
  console.log(`  API        http://localhost:${port}/v1`);
  for (const ip of lan) console.log(`  LAN        http://${ip}:${port}/v1`);
  console.log(`  Android emulator  http://10.0.2.2:${port}/v1`);
  console.log(`  asset URLs ${publicBase}/…   (set PUBLIC_BASE_URL to change)`);
  console.log(`  data       ${paths.root}`);
  if (!process.env["ADMIN_TOKEN"]) console.log(`  admin token: dev default (set ADMIN_TOKEN to change)`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
