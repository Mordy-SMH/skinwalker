import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Job, Problem, Runner } from "../core/tasks.ts";
import type { Tool, ToolResult } from "../core/tools.ts";
import { CodexBrain, type CodexOptions } from "./codex.ts";

/** A plan that agents can run on. */
export interface Provider {
  id: string;
  name: string;
  /** Said under the choice, in the app. */
  about: string;
  /** Empty when they can't be listed. The first choice is always the plan's default. */
  models: { id: string; name: string; efforts: string[] }[];
}

const EFFORTS = ["low", "medium", "high", "xhigh", "max"];

/** Claude does its thinking in the sandbox, where Claude Code keeps its own sign-in. */
export const CLAUDE: Provider = {
  id: "claude",
  name: "Claude",
  about: "Uses your Claude plan, through Claude Code in the sandbox. Never API credits.",
  models: [
    { id: "opus", name: "Opus", efforts: EFFORTS },
    { id: "sonnet", name: "Sonnet", efforts: EFFORTS },
    { id: "haiku", name: "Haiku", efforts: EFFORTS },
  ],
};

export const CHATGPT: Omit<Provider, "models"> = {
  id: "chatgpt",
  name: "ChatGPT",
  about: "Uses your ChatGPT plan and the sign-in that this app has already. These agents can't search the web by themselves, only with commands.",
};

export interface SandboxOptions {
  /** The sandbox's scripts. */
  scripts: string;
  codex: CodexOptions;
  /** Starts agent-task without Windows. The tests use it. */
  command?: string[];
}

const powershell = (script: string) => [
  join(process.env.SystemRoot ?? "C:\\Windows", "System32\\WindowsPowerShell\\v1.0\\powershell.exe"),
  ..."-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File".split(" "),
  script,
];

/** Runs jobs in the sandbox on this PC. ../sandbox/linux/agent-task describes the lines that go back and forth. */
export function sandbox({ scripts, codex, command }: SandboxOptions): Runner {
  return (job, tell) => {
    if (process.platform !== "win32" && !command) {
      tell({ type: "end", ok: false, text: "Agents need Windows.", problem: "setup" });
      return { stop() {}, answer() {} };
    }
    const [program, ...args] = command ?? powershell(join(scripts, "Run-Agent.ps1"));
    const child = spawn(program!, args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    child.stdin.on("error", () => {});
    const send = (message: object) => child.stdin.write(`${Buffer.from(JSON.stringify(message)).toString("base64")}\n`);
    const { provider, model, effort, files, ...rest } = job;
    const guest = provider === CHATGPT.id ? new Guest(job, codex, send) : null;
    let over = false;
    /** What the sandbox's scripts can do. They change only when the user runs setup again. */
    let version = 1;
    let errors = "";
    const end = (ok: boolean, text: string, problem?: Problem) => {
      if (over) return;
      over = true;
      // Its last sign that nobody needs the sandbox any more.
      child.stdin.end();
      void guest?.close();
      tell({ type: "end", ok, text, ...(problem && { problem }) });
    };
    child.on("error", (error) => end(false, `The sandbox didn't start: ${error.message}`));
    child.stderr.on("data", (more) => (errors = (errors + more).slice(-1000)));
    child.on("close", () => end(false, `The sandbox stopped by itself. ${errors}`.trim()));
    createInterface({ input: child.stdout }).on("line", (line) => {
      const message = parse(line);
      if (!message) errors = `${errors}\n${line}`.slice(-1000);
      else if (over) return;
      else if (message.type === "hello") version = Number(message.version);
      else if (version < 3 && (files.length > 250 || files.reduce((sum, { data }) => sum + data.length, 0) > 40_000_000))
        end(false, "The sandbox is older than the app and can't take a project this big. Run Setup-Sandbox.ps1 again.", "setup");
      else if (version < 2 && files.length) end(false, "The sandbox is older than the app and can't carry on from earlier work. Run Setup-Sandbox.ps1 again.", "setup");
      else if (message.type === "question") tell({ type: "question", id: String(message.id), text: String(message.text) });
      else if (message.type === "step") tell({ type: "step", text: String(message.text) });
      else if (message.type === "file") tell({ type: "file", path: String(message.path), data: Buffer.from(message.data, "base64") });
      else if (message.type === "end") end(message.ok === true, String(message.text), guest?.problem ?? message.problem);
      else if (message.type === "ready") void guest?.work(message.tools, message.prompt);
      else if (message.type === "answer") guest?.answered(String(message.call), { ok: message.ok === true, text: String(message.text) });
    });
    send({ ...rest, files: files.length, ...(guest ? { brain: "app" } : { model, effort }) });
    for (const { path, data } of files) send({ put: path, data: data.toString("base64") });
    return {
      stop() {
        over = true;
        child.stdin.end();
        void guest?.close();
      },
      answer: (id, text) => void (over || send({ answer: id, ok: true, text })),
    };
  };
}

/** ChatGPT, using a computer in the sandbox. It does its thinking here, but as for the character, that computer's tools are all it has. */
class Guest {
  problem: Problem | undefined;
  private readonly brain: CodexBrain;
  private readonly waiting = new Map<string, (result: ToolResult) => void>();
  private calls = 0;

  constructor(
    private readonly job: Job,
    private readonly options: CodexOptions,
    private readonly send: (message: object) => void,
  ) {
    this.brain = new CodexBrain({ ...options, reminder: "Finish the task, then report." });
    this.brain.use(job.model || undefined, job.effort || undefined);
  }

  async work(tools: { name: string; description: string; inputSchema: Record<string, unknown> }[], prompt: string): Promise<void> {
    let report = "";
    try {
      if (!this.options.provider && !(await this.brain.signedIn())) {
        this.problem = "sign-in";
        throw new Error("The app isn't signed in to ChatGPT.");
      }
      await this.brain.begin({
        instructions: prompt,
        tools: tools.map(({ name, description, inputSchema }): Tool => ({ name, description, parameters: inputSchema })),
        history: [],
        callTool: (name, args) => {
          // Only what comes after the last tool is the report.
          report = "";
          const call = String(++this.calls);
          return new Promise((resolve) => {
            this.waiting.set(call, resolve);
            this.send({ call, name, args });
          });
        },
      });
      await this.brain.reply(this.job.brief, (more) => (report += more));
      this.send({ done: true, ok: true, text: report.trim() });
    } catch (error) {
      this.send({ done: true, ok: false, text: (error as Error).message });
    }
  }

  answered(call: string, result: ToolResult): void {
    this.waiting.get(call)?.(result);
    this.waiting.delete(call);
  }

  close(): Promise<void> {
    return this.brain.close();
  }
}

function parse(line: string): Record<string, any> | null {
  try {
    const message = JSON.parse(line);
    return typeof message === "object" ? message : null;
  } catch {
    return null;
  }
}

/** Open the window where the user signs the sandbox in to Claude. */
export function signInToClaude(scripts: string): Promise<void> {
  if (process.platform !== "win32") return Promise.reject(new Error("Agents need Windows."));
  const [program, ...args] = powershell(join(scripts, "Sign-In-Claude.ps1"));
  const child = spawn(program!, args, { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
  let errors = "";
  child.stderr.on("data", (more) => (errors += more));
  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => (code ? reject(new Error(errors.trim().slice(0, 500) || "The sign-in window didn't open.")) : resolve()));
  });
}

/** Save what came out of the sandbox marked as a download, so Windows warns before it runs. */
export function saveFromOutside(path: string, data: Buffer): void {
  writeFileSync(path, data, { flag: "wx" });
  if (process.platform === "win32") writeFileSync(`${path}:Zone.Identifier`, "[ZoneTransfer]\r\nZoneId=3\r\n");
}
