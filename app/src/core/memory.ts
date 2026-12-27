import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Message } from "./brain.ts";
import type { Tool, Toolbox, ToolResult } from "./tools.ts";

const MAX_FACTS = 200;
const MAX_FACT_LENGTH = 300;

/** What the character knows: the conversation, and facts worth keeping. Both are files on this PC. */
export class Memory implements Toolbox {
  readonly facts: string[];
  private readonly messages: Message[];
  private readonly factsFile: string;
  private readonly chatFile: string;

  constructor(folder: string) {
    mkdirSync(folder, { recursive: true });
    this.factsFile = join(folder, "facts.json");
    this.chatFile = join(folder, "chat.jsonl");
    this.facts = existsSync(this.factsFile) ? JSON.parse(readFileSync(this.factsFile, "utf8")) : [];
    this.messages = existsSync(this.chatFile) ? readFileSync(this.chatFile, "utf8").split("\n").flatMap(parse) : [];
  }

  readonly tools: Tool[] = [
    {
      name: "remember",
      description: "Keep one lasting fact about the user or your life together, such as a preference or a plan.",
      parameters: {
        type: "object",
        properties: { fact: { type: "string", maxLength: MAX_FACT_LENGTH } },
        required: ["fact"],
        additionalProperties: false,
      },
    },
    {
      name: "forget",
      description: "Drop a fact you remember that is wrong, out of date or unwanted. Give its exact text.",
      parameters: {
        type: "object",
        properties: { fact: { type: "string" } },
        required: ["fact"],
        additionalProperties: false,
      },
    },
  ];

  async call(name: string, { fact }: Record<string, unknown>): Promise<ToolResult> {
    if (typeof fact !== "string" || !fact.trim()) return { ok: false, text: "Give the fact as text." };
    const index = this.facts.indexOf(fact.trim());
    if (name === "forget") {
      if (index < 0) return { ok: false, text: "You don't remember that exact fact." };
      this.facts.splice(index, 1);
    } else {
      if (fact.length > MAX_FACT_LENGTH) return { ok: false, text: `Keep it under ${MAX_FACT_LENGTH} characters.` };
      if (this.facts.length >= MAX_FACTS) return { ok: false, text: "Your memory is full. Forget something first." };
      if (index < 0) this.facts.push(fact.trim());
    }
    // Written beside the old file and swapped in, so a crash can't leave half a file.
    writeFileSync(`${this.factsFile}.new`, JSON.stringify(this.facts, null, 2));
    renameSync(`${this.factsFile}.new`, this.factsFile);
    return { ok: true, text: "Done." };
  }

  add(message: Message): void {
    this.messages.push(message);
    appendFileSync(this.chatFile, `${JSON.stringify(message)}\n`);
  }

  /** The latest messages that fit in this many characters, oldest first. */
  recent(characters: number): Message[] {
    let start = this.messages.length;
    let left = characters;
    while (start > 0 && (left -= this.messages[start - 1]!.text.length) >= 0) start--;
    return this.messages.slice(start);
  }
}

/** Skip a line that was cut off by a crash. */
function parse(line: string): Message[] {
  try {
    const { from, text } = JSON.parse(line) as Message;
    return typeof text === "string" && (from === "user" || from === "character") ? [{ from, text }] : [];
  } catch {
    return [];
  }
}
