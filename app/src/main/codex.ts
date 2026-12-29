import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { BrainError, type Brain, type Limit, type Model, type Session } from "../core/brain.ts";
import type { ToolResult } from "../core/tools.ts";

export interface CodexOptions {
  /** Where Codex keeps the ChatGPT sign-in. Separate from any Codex the user has already. */
  folder: string;
  openBrowser(url: string): void;
  /** Said to the model once more, below the instructions. Codex insists on it. */
  reminder?: string;
  /** Extra lines for config.toml, and a model provider defined there. The tests use these. */
  config?: string;
  provider?: string;
}

type Json = Record<string, any>;

interface Turn {
  onText(text: string): void;
  onThought?(text: string): void;
  /** The section of the summary now streaming in, to put a blank line between two. */
  section?: string;
  id?: string;
  /** The message now streaming in, to put a space between two. */
  item?: string;
  stopped?: boolean;
  resolve(): void;
  reject(error: Error): void;
}

const PACKAGES: Record<string, [name: string, target: string]> = {
  "win32-x64": ["@openai/codex-win32-x64", "x86_64-pc-windows-msvc"],
  "win32-arm64": ["@openai/codex-win32-arm64", "aarch64-pc-windows-msvc"],
  "linux-x64": ["@openai/codex-linux-x64", "x86_64-unknown-linux-musl"],
  "linux-arm64": ["@openai/codex-linux-arm64", "aarch64-unknown-linux-musl"],
  "darwin-x64": ["@openai/codex-darwin-x64", "x86_64-apple-darwin"],
  "darwin-arm64": ["@openai/codex-darwin-arm64", "aarch64-apple-darwin"],
};

/** These are ways for Codex to run long coding jobs, not levels of thinking. */
const WORK_MODES = ["ultra", "persistent"];

function program(): string {
  const found = PACKAGES[`${process.platform}-${process.arch}`];
  if (!found) throw new BrainError("Codex doesn't support this kind of PC.");
  const [name, target] = found;
  const require = createRequire(import.meta.url);
  // The package sits next to @openai/codex, which pins its version.
  const root = dirname(createRequire(require.resolve("@openai/codex/package.json")).resolve(`${name}/package.json`));
  return join(root, "vendor", target, "bin", process.platform === "win32" ? "codex.exe" : "codex");
}

/**
 * ChatGPT on the user's own plan, through `codex app-server`.
 *
 * Codex is a coding agent, so by default its model gets a shell and can edit
 * files. `isolatedDynamicTools` takes all of that away: the model sees the
 * session's tools and nothing else. test/codex.test.ts holds Codex to that.
 */
export class CodexBrain implements Brain {
  /** What the next conversation uses. */
  uses: { model?: string; effort?: string } = {};
  private child: ChildProcess | null = null;
  private ready: Promise<void> | null = null;
  private lastId = 0;
  private readonly waiting = new Map<number, { resolve(result: any): void; reject(error: Error): void }>();
  private thread: string | null = null;
  private session: Session | null = null;
  private turn: Turn | null = null;
  private login: { id?: string; resolve(): void; reject(error: Error): void } | null = null;

  constructor(private readonly options: CodexOptions) {}

  async signedIn(): Promise<boolean> {
    return (await this.request("account/read", {})).account?.type === "chatgpt";
  }

  /** Open ChatGPT's sign-in page and wait until the user is through. */
  async signIn(): Promise<void> {
    this.login?.reject(new BrainError("Sign-in was started again."));
    const { authUrl, loginId } = await this.request("account/login/start", { type: "chatgpt" });
    const done = new Promise<void>((resolve, reject) => (this.login = { id: loginId, resolve, reject }));
    this.options.openBrowser(authUrl);
    await done;
  }

  /** The models Codex offers for this sign-in. */
  async models(): Promise<Model[]> {
    const models: Model[] = [];
    let cursor: string | null = null;
    do {
      const page: Json = await this.request("model/list", { cursor });
      for (const { model, displayName, supportedReasoningEfforts, defaultReasoningEffort, isDefault, hidden, inputModalities } of page.data)
        if (!hidden)
          models.push({
            id: model,
            name: displayName,
            efforts: supportedReasoningEfforts.map((one: Json) => one.reasoningEffort).filter((one: string) => !WORK_MODES.includes(one)),
            defaultEffort: defaultReasoningEffort,
            isDefault,
            hears: inputModalities.includes("audio"),
          });
      cursor = page.nextCursor;
    } while (cursor);
    return models;
  }

  /** How much of the plan is used. Everything that uses Codex on this plan counts, not only this app. */
  async limits(): Promise<Limit[]> {
    const { rateLimits, rateLimitsByLimitId } = await this.request("account/rateLimits/read", { excludeResetCreditDetails: true });
    const windows = ({ primary, secondary }: Json, name?: string): Limit[] =>
      [primary, secondary].filter(Boolean).map(({ usedPercent, windowDurationMins, resetsAt }: Json) => ({
        ...(name && { name }),
        ...(windowDurationMins && { minutes: windowDurationMins }),
        used: usedPercent,
        ...(resetsAt && { resetsAt: resetsAt * 1000 }),
      }));
    // Some models have a limit of their own. It matters once it is being used.
    const others = Object.entries<Json>(rateLimitsByLimitId ?? {}).filter(([id]) => id !== (rateLimits.limitId ?? "codex"));
    return [
      ...windows(rateLimits),
      ...others.flatMap(([id, limit]) => windows(limit, limit.limitName ?? id)).filter(({ used }) => used > 0),
    ];
  }

  /** Use another model from the next conversation on. Leave both out for the plan's default. */
  use(model?: string, effort?: string): void {
    this.uses = { ...(model && { model }), ...(effort && { effort }) };
  }

  async begin(session: Session): Promise<void> {
    this.thread = null;
    this.session = session;
    const started = await this.request("thread/start", {
      baseInstructions: session.instructions,
      developerInstructions: this.options.reminder ?? "Stay in character.",
      isolatedDynamicTools: true,
      ephemeral: true,
      environments: [],
      approvalPolicy: "never",
      sandbox: "read-only",
      cwd: this.options.folder,
      dynamicTools: session.tools.map(({ name, description, parameters }) => ({
        type: "function",
        name,
        description,
        inputSchema: parameters,
      })),
      ...(this.uses.model && { model: this.uses.model }),
      ...(this.options.provider && { modelProvider: this.options.provider }),
    });
    if (started.isolatedDynamicTools !== true)
      throw new BrainError("This version of Codex would give the model a command line, so it was not started.");
    if (session.history.length)
      await this.request("thread/inject_items", {
        threadId: started.thread.id,
        items: session.history.map(({ from, text, pictures = [] }) => ({
          type: "message",
          role: from === "user" ? "user" : "assistant",
          content: [
            // Someone can send a picture without a word.
            ...(text ? [{ type: from === "user" ? "input_text" : "output_text", text }] : []),
            ...pictures.flatMap(inline).map((image_url) => ({ type: "input_image", image_url })),
          ],
        })).filter(({ content }) => content.length),
      });
    this.thread = started.thread.id;
  }

  async reply(text: string, onText: (text: string) => void, onThought?: (text: string) => void, pictures: string[] = []): Promise<void> {
    if (!this.thread) throw new BrainError("ChatGPT lost its place. Send your message again.");
    const over = new Promise<void>((resolve, reject) => (this.turn = { onText, onThought, resolve, reject }));
    // Codex can stop between the two awaits below. Without this, Node would call that unhandled.
    over.catch(() => {});
    try {
      await this.request("turn/start", {
        threadId: this.thread,
        input: [{ type: "text", text, text_elements: [] }, ...pictures.flatMap(inline).map((url) => ({ type: "image", url }))],
        ...(this.uses.effort && { effort: this.uses.effort }),
        // Newer models give no summary unless asked. OpenAI never gives the thinking itself.
        ...(onThought && { summary: "detailed" }),
      });
      await over;
    } finally {
      this.turn = null;
    }
  }

  async stop(): Promise<void> {
    if (!this.turn) return;
    this.turn.stopped = true;
    // Without an id the turn hasn't started yet. It is stopped as soon as it does.
    if (this.turn.id) await this.request("turn/interrupt", { threadId: this.thread, turnId: this.turn.id });
  }

  /** Stop Codex. Resolves once it has really exited and lets go of its files. */
  async close(): Promise<void> {
    const { child } = this;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    child.kill();
    await exited;
  }

  private async request(method: string, params: Json): Promise<any> {
    this.ready ??= this.launch();
    await this.ready;
    return this.ask(method, params);
  }

  private ask(method: string, params: Json): Promise<any> {
    const id = ++this.lastId;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.write({ id, method, params });
    });
  }

  private write(message: Json): void {
    this.child?.stdin?.write(`${JSON.stringify(message)}\n`);
  }

  private async launch(): Promise<void> {
    const { folder, config = "" } = this.options;
    mkdirSync(folder, { recursive: true });
    // "auto" keeps the sign-in in the Windows credential store when it can.
    // Codex would also download plugins in the background, which nothing here can use.
    const features = "[features]\nplugins = false\nremote_plugin = false\napps = false";
    writeFileSync(join(folder, "config.toml"), `cli_auth_credentials_store = "auto"\n${config}\n${features}`);

    const env: NodeJS.ProcessEnv = { ...process.env, CODEX_HOME: folder };
    // Plan only: a key lying around on the PC must never be billed.
    delete env.OPENAI_API_KEY;
    delete env.CODEX_API_KEY;
    const child = spawn(program(), ["app-server", "--strict-config", "--forced-login-method", "chatgpt"], {
      env,
      cwd: folder,
      stdio: ["pipe", "pipe", "ignore"],
      windowsHide: true,
    });
    this.child = child;
    child.stdin.on("error", () => {});
    child.on("error", (error) => this.ended(child, error.message));
    child.on("exit", (code) => this.ended(child, `code ${code}`));
    createInterface({ input: child.stdout }).on("line", (line) => this.receive(JSON.parse(line)));

    await this.ask("initialize", {
      clientInfo: { name: "skinwalker", title: "Skinwalker", version: "0.1.0" },
      capabilities: { experimentalApi: true },
    });
    this.write({ method: "initialized" });
  }

  private ended(child: ChildProcess, reason: string): void {
    if (this.child !== child) return;
    const error = new BrainError(`Codex stopped (${reason}). Send your message again to restart it.`);
    this.child = this.ready = this.thread = null;
    for (const { reject } of this.waiting.values()) reject(error);
    this.waiting.clear();
    this.turn?.reject(error);
    this.login?.reject(error);
    this.login = null;
  }

  private receive(message: Json): void {
    const { id, method, params } = message;
    if (method === undefined) {
      const waiting = this.waiting.get(id);
      this.waiting.delete(id);
      if (message.error) waiting?.reject(new BrainError(message.error.message));
      else waiting?.resolve(message.result);
    } else if (id !== undefined) void this.answer(id, method, params);
    else this.notice(method, params);
  }

  /** Codex asks us something. Tool calls are the only thing we ever say yes to. */
  private async answer(id: number, method: string, params: Json): Promise<void> {
    if (method !== "item/tool/call" || params.threadId !== this.thread || !this.session)
      return this.write({ id, error: { code: -32601, message: "Not allowed." } });
    const isObject = params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments);
    const result = await this.session
      .callTool(params.tool, isObject ? params.arguments : {})
      .catch((): ToolResult => ({ ok: false, text: "Something went wrong." }));
    const contentItems = [
      { type: "inputText", text: result.text },
      ...(result.images ?? []).map((imageUrl) => ({ type: "inputImage", imageUrl })),
      ...(result.sound ? [{ type: "inputAudio", audioUrl: result.sound }] : []),
    ];
    this.write({ id, result: { contentItems, success: result.ok } });
  }

  private notice(method: string, params: Json): void {
    if (method === "account/login/completed") {
      if (this.login && params.loginId === this.login.id) {
        if (params.success) this.login.resolve();
        else this.login.reject(new BrainError(params.error ?? "Sign-in didn't finish."));
        this.login = null;
      }
      return;
    }
    const turn = this.turn;
    if (!turn || params?.threadId !== this.thread) return;
    if (method === "turn/started") {
      turn.id = params.turn.id;
      if (turn.stopped) void this.stop().catch(() => {});
    } else if (method === "item/agentMessage/delta") {
      if (turn.item && turn.item !== params.itemId) turn.onText(" ");
      turn.item = params.itemId;
      turn.onText(params.delta);
    } else if (method === "item/reasoning/summaryTextDelta") {
      const section = `${params.itemId} ${params.summaryIndex}`;
      if (turn.section && turn.section !== section) turn.onThought?.("\n\n");
      turn.section = section;
      turn.onThought?.(params.delta);
    } else if (method === "turn/completed") {
      const { status, error } = params.turn;
      if (status === "failed") turn.reject(explain(error));
      else turn.resolve();
    }
  }
}

/** A picture's file as a data URL. One that is gone from the disk is left out. */
function inline(file: string): string[] {
  try {
    return [`data:image/${file.endsWith(".png") ? "png" : "jpeg"};base64,${readFileSync(file, "base64")}`];
  } catch {
    return [];
  }
}

function explain(error: { message: string; codexErrorInfo: unknown } | null): BrainError {
  switch (error?.codexErrorInfo) {
    case "usageLimitExceeded":
      return new BrainError(`Your ChatGPT plan's limit is used up for now. ${error.message}`);
    case "unauthorized":
      return new BrainError("ChatGPT signed you out. Restart the app and sign in again.");
    case "modelNotFound":
      return new BrainError("Your ChatGPT plan can't use this model. Pick another one below.");
    default:
      return new BrainError(error?.message ?? "ChatGPT didn't answer.");
  }
}
