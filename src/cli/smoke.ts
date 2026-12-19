import { formatSteps, runSmoke } from "./smokeLib.js";

// Usage: pnpm smoke [--require-media] [--stage kg1|kg2]   (env: SMOKE_BASE_URL, ADMIN_TOKEN)
// Run against a server started with `pnpm dev`.
async function main() {
  const args = process.argv.slice(2);
  const stageIdx = args.indexOf("--stage");
  const stage = (stageIdx >= 0 ? args[stageIdx + 1] : "kg1") as "kg1" | "kg2";
  const baseUrl = process.env["SMOKE_BASE_URL"] ?? `http://127.0.0.1:${process.env["PORT"] ?? 8787}`;
  const { ok, steps } = await runSmoke({
    baseUrl,
    stage,
    requireMedia: args.includes("--require-media"),
    adminToken: process.env["ADMIN_TOKEN"] ?? "dev-admin-token",
    contentRoot: process.cwd(),
  });
  console.log(`smoke → ${baseUrl}\n`);
  console.log(formatSteps(steps));
  console.log(`\n${ok ? "SMOKE PASS" : "SMOKE FAIL"}`);
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  const msg = e instanceof Error ? e.message : String(e);
  console.error(msg.includes("fetch failed") ? `cannot reach the server — is \`pnpm dev\` running? (${msg})` : msg);
  process.exit(1);
});
