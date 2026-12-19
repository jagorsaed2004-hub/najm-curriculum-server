import fs from "node:fs";
import path from "node:path";
import { parsePackageFiles, type RawPackageInput } from "../domain/content/loader.js";
import type { PackageFiles } from "../domain/contracts/content.js";

const REQUIRED = [
  "manifest.json",
  "skills.json",
  "planet_map.json",
  "items.json",
  "exercises.json",
  "audio_manifest.csv",
  "image_manifest.csv",
] as const;

export function readPackageDir(dir: string): PackageFiles {
  const input = {} as RawPackageInput;
  for (const name of REQUIRED) {
    const p = path.join(dir, name);
    if (!fs.existsSync(p)) throw new Error(`missing ${name} in ${dir}`);
    (input as unknown as Record<string, string>)[name] = fs.readFileSync(p, "utf8");
  }
  const report = path.join(dir, "report.md");
  if (fs.existsSync(report)) input["report.md"] = fs.readFileSync(report, "utf8");
  return parsePackageFiles(input);
}

export function readPackageFromMap(files: Record<string, string>): PackageFiles {
  const input = {} as RawPackageInput;
  for (const name of REQUIRED) {
    const text = files[name] ?? files[`content/${name}`];
    if (text === undefined) throw new Error(`missing ${name}`);
    (input as unknown as Record<string, string>)[name] = text;
  }
  if (files["report.md"]) input["report.md"] = files["report.md"];
  return parsePackageFiles(input);
}
