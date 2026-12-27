import { spawn } from "node:child_process";
import { dirname } from "node:path";
import { shell } from "electron";
import { isFullPath, type Action } from "../core/commands.ts";

/** Do what the gate has approved. */
export async function carryOut(action: Action): Promise<void> {
  if ("run" in action) return run(action.run);
  if (!isFullPath(action.open)) return shell.openExternal(action.open);
  const problem = await shell.openPath(action.open);
  if (problem) throw new Error(problem);
}

/** Start a program without a shell. One still running after three seconds counts as started. */
function run([program, ...args]: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(program!, args, { cwd: dirname(program!), detached: true, stdio: "ignore", windowsHide: true });
    const timer = setTimeout(resolve, 3000);
    child.on("error", reject);
    child.on("exit", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`It ended with code ${code}.`));
    });
    child.unref();
  });
}
