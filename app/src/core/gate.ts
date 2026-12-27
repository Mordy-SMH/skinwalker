import { resolve, toTool, type Action, type Command } from "./commands.ts";
import type { Tool, Toolbox, ToolResult } from "./tools.ts";

export type Outcome = "done" | "declined" | "refused" | "failed";

export interface GateOptions {
  /** Ask the user. Anything but `true` means no. */
  ask(command: Command, action: Action): Promise<boolean>;
  carryOut(action: Action): Promise<void>;
  /** Hears about every request, including refused ones. */
  record(entry: { name: string; args: Record<string, unknown>; outcome: Outcome; detail?: string }): void;
}

/** The only way from the brain to the PC. Whatever is not on the list is refused. */
export class CommandGate implements Toolbox {
  readonly tools: Tool[];
  private readonly commands: Map<string, Command>;

  constructor(
    commands: Command[],
    private readonly options: GateOptions,
  ) {
    this.commands = new Map(commands.map((command) => [command.name, command]));
    this.tools = commands.map(toTool);
  }

  async call(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const finish = (outcome: Outcome, text: string, detail?: string): ToolResult => {
      this.options.record({ name, args, outcome, ...(detail && { detail }) });
      return { ok: outcome === "done", text };
    };

    const command = this.commands.get(name);
    if (!command) return finish("refused", `${name} is not on the user's list of approved commands.`);
    let action: Action;
    try {
      action = resolve(command, args);
    } catch (error) {
      return finish("refused", (error as Error).message);
    }
    try {
      if (command.approval !== "run" && (await this.options.ask(command, action)) !== true)
        return finish("declined", "The user said no.");
      await this.options.carryOut(action);
    } catch (error) {
      return finish("failed", "Windows couldn't do it.", (error as Error).message);
    }
    return finish("done", "Done.");
  }
}
