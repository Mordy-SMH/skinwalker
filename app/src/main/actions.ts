import { spawn } from "node:child_process";
import { dirname } from "node:path";
import { shell } from "electron";
import type { Action } from "../core/whitelist.ts";

/** Do something the user has approved. Says how it went, but never what a program printed. */
export async function carryOut(action: Action): Promise<string> {
  if ("run" in action) return run(action.run);
  await shell.openExternal(action.open);
  return "Opened.";
}

/** Start a program without a shell, and watch it for three seconds. */
function run([program, ...args]: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(program!, args, { cwd: dirname(program!), detached: true, stdio: "ignore" });
    const timer = setTimeout(resolve, 3000, "Started.");
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve(code === 0 ? "Done." : `It ran and ended with code ${code}, which may mean it didn't work.`);
    });
    child.unref();
  });
}
