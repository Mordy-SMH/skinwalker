import type { Tool, ToolResult } from "./tools.ts";

/** What went on behind a reply, in order. */
export interface Thinking {
  parts: Thought[];
  /** How long it took until the words that followed. Missing while it goes on. */
  seconds?: number;
}

/** The brain's own summary of its thoughts, in Markdown, or a tool it used. */
export type Thought = { type: "summary"; text: string } | Step;

export interface Step {
  type: "step";
  /** What was done, such as "Read file". */
  name: string;
  /** What it was done with, such as the file. */
  about?: string;
  /** Why it didn't work. */
  problem?: string;
}

const MAX_ABOUT = 200;

const short = (text: string): string => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > MAX_ABOUT ? `${line.slice(0, MAX_ABOUT - 1)}…` : line;
};

/** Tools list their most telling field first, after an id that means nothing to the user. */
function aboutOf(tool: Tool | undefined, args: Record<string, unknown>): string {
  if (tool?.subject) return short(tool.subject(args));
  const fields = Object.keys((tool?.parameters.properties as object | undefined) ?? {});
  const told = fields.filter((field) => field !== "id").map((field) => args[field]);
  return short(told.find((value): value is string => typeof value === "string" && !!value.trim()) ?? "");
}

/** Keeps track of the thinking behind one reply, and passes it on whenever it changes. */
export class ThinkingReader {
  private readonly parts: Thought[] = [];
  private seconds: number | undefined;
  private readonly started: number;

  constructor(
    private readonly show: (thinking: Thinking) => void,
    private readonly now: () => number,
  ) {
    this.started = now();
  }

  /** What there is so far, if anything. */
  get thinking(): Thinking | undefined {
    if (!this.parts.length) return undefined;
    return { parts: this.parts.map((part) => ({ ...part })), ...(this.seconds !== undefined && { seconds: this.seconds }) };
  }

  /** More of the summary. */
  add(text: string): void {
    const last = this.parts.at(-1);
    if (last?.type === "summary") last.text += text;
    else if (text.trim()) this.parts.push({ type: "summary", text: text.trimStart() });
    else return;
    this.goOn();
  }

  /** A tool is being used. Call what this returns with its result. */
  step(name: string, tool: Tool | undefined, args: Record<string, unknown>): (result: ToolResult) => void {
    const about = aboutOf(tool, args);
    const words = name.replaceAll("_", " ");
    const step: Step = { type: "step", name: words.charAt(0).toUpperCase() + words.slice(1), ...(about && { about }) };
    this.parts.push(step);
    this.goOn();
    return ({ ok, text }) => {
      if (ok) return;
      step.problem = short(text);
      this.tell();
    };
  }

  /** Words of the reply follow, or it is over. */
  pause(): void {
    if (!this.parts.length || this.seconds !== undefined) return;
    this.seconds = Math.max(1, Math.round((this.now() - this.started) / 1000));
    this.tell();
  }

  private goOn(): void {
    this.seconds = undefined;
    this.tell();
  }

  private tell(): void {
    this.show(this.thinking!);
  }
}

/** Read what was kept in a file. */
export function readThinking(kept: unknown): Thinking | undefined {
  const { parts, seconds } = (kept ?? {}) as Partial<Thinking>;
  if (!Array.isArray(parts)) return undefined;
  const good = parts.filter((part) => typeof (part?.type === "summary" ? part.text : part?.type === "step" && part.name) === "string");
  return good.length ? { parts: good, seconds: typeof seconds === "number" ? seconds : 1 } : undefined;
}
