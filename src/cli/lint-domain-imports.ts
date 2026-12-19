import fs from "node:fs";
import path from "node:path";

const root = path.resolve("src/domain");
const bad: string[] = [];

function walk(dir: string): void {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p);
    else if (ent.name.endsWith(".ts")) {
      const text = fs.readFileSync(p, "utf8");
      if (/from\s+["'].*\/(infra|api)\//.test(text) || /from\s+["']\.\.\/\.\.\/(infra|api)/.test(text)) {
        bad.push(p);
      }
    }
  }
}

walk(root);
if (bad.length) {
  console.error(bad.join("\n"));
  process.exit(1);
}
console.log("PASS");
