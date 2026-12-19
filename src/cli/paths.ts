import path from "node:path";

/** Local data layout shared by `pnpm dev` and `pnpm seed` (override the root with NAJM_DATA_DIR). */
export function dataPaths(cwd: string) {
  const root = path.resolve(cwd, process.env["NAJM_DATA_DIR"] ?? ".data");
  return {
    root,
    pglite: path.join(root, "pglite"),
    objects: path.join(root, "assets"),
  };
}
