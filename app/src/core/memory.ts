import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { save } from "./save.ts";
import type { Tool, Toolbox, ToolResult } from "./tools.ts";

const MAX_FACTS = 200;
const MAX_FACT_LENGTH = 300;

/** The facts a character keeps, whichever chat they came from. They are in a file on this PC. */
export class Memory implements Toolbox {
  readonly facts: string[];
  private readonly factsFile: string;

  constructor(folder: string) {
    mkdirSync(folder, { recursive: true });
    this.factsFile = join(folder, "facts.json");
    this.facts = existsSync(this.factsFile) ? JSON.parse(readFileSync(this.factsFile, "utf8")) : [];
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
    save(this.factsFile, this.facts);
    return { ok: true, text: "Done." };
  }
}
