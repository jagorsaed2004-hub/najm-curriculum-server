import { formatValidation, validatePackage } from "../domain/content/validator.js";
import { readPackageDir } from "./read-package.js";

const dir = process.argv[2];
if (!dir) {
  console.error("Usage: pnpm validate content/<curriculum_id>");
  process.exit(2);
}

try {
  const files = readPackageDir(dir);
  const result = validatePackage(files);
  console.log(formatValidation(result));
  process.exit(result.ok ? 0 : 1);
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
