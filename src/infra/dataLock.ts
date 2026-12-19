import fs from "node:fs";
import path from "node:path";

/**
 * PGlite is single-process: two processes opening the same data dir can corrupt it.
 * `pnpm dev` and `pnpm seed` both take this lock; the second one fails with a clear message.
 */
export interface DataLock {
  release(): void;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function acquireDataLock(dataRoot: string, owner: string): DataLock {
  fs.mkdirSync(dataRoot, { recursive: true });
  const file = path.join(dataRoot, "najm.lock");
  if (fs.existsSync(file)) {
    try {
      const held = JSON.parse(fs.readFileSync(file, "utf8")) as { pid: number; owner: string };
      if (held.pid !== process.pid && alive(held.pid)) {
        throw new Error(
          `${dataRoot} is in use by "${held.owner}" (pid ${held.pid}). Stop it first (Ctrl+C in its terminal), then run this again.`,
        );
      }
    } catch (e) {
      if (e instanceof SyntaxError) {
        // unreadable lock file → treat as stale
      } else {
        throw e;
      }
    }
  }
  fs.writeFileSync(file, JSON.stringify({ pid: process.pid, owner, since: new Date().toISOString() }));
  let released = false;
  return {
    release() {
      if (released) return;
      released = true;
      try {
        const held = JSON.parse(fs.readFileSync(file, "utf8")) as { pid: number };
        if (held.pid === process.pid) fs.unlinkSync(file);
      } catch {
        // already gone
      }
    },
  };
}
