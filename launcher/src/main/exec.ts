import { execFile } from "node:child_process";

export type Runner = (
  cmd: string,
  args: string[],
  opts?: { timeoutMs?: number },
) => Promise<{ code: number; stdout: string; stderr: string }>;

/** Runs a command with no shell. Never rejects: failures come back as values.
 *  Timeout -> 124, missing command -> 127. */
export const run: Runner = (cmd, args, opts) =>
  new Promise((resolve) => {
    execFile(
      cmd,
      args,
      { timeout: opts?.timeoutMs, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (!err) return resolve({ code: 0, stdout, stderr });
        const e = err as NodeJS.ErrnoException & { killed?: boolean; code?: number | string };
        if (e.killed) return resolve({ code: 124, stdout, stderr });
        if (e.code === "ENOENT") return resolve({ code: 127, stdout: "", stderr: e.message });
        resolve({ code: typeof e.code === "number" ? e.code : 1, stdout, stderr });
      },
    );
  });
