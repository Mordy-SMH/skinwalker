import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { posix, win32 } from "node:path";
import { save } from "./save.ts";
import type { Tool, Toolbox, ToolResult } from "./tools.ts";

/** Exactly what happens, with nothing left to fill in: start a program, or open a link. */
export type Action = { run: string[] } | { open: string };

export interface Command {
  name: string;
  /** What it does, in the character's words. */
  description: string;
  action: Action;
}

export interface Request extends Command {
  id: string;
  why: string;
}

export interface Lists {
  approved: Command[];
  requests: Request[];
}

export interface WhitelistOptions {
  file: string;
  /** Do an approved action. The text it resolves to is told to the character. */
  carryOut(action: Action): Promise<string>;
  record(entry: { event: string; name: string; action?: Action; detail?: string }): void;
  /** Something was requested, approved, declined or removed. */
  changed(): void;
  /** Whether the character could swap this program for another one. */
  canChange(path: string): boolean;
}

const MAX_REQUESTS = 5;

const text = (maxLength: number, description: string) => ({ type: "string", maxLength, description });
const object = (properties: Record<string, object>, required: string[]) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

/**
 * The commands the user has approved. It starts empty.
 *
 * The character can run what is on it and ask for more. Only `decide` and
 * `remove` change it, and those are for the app's own buttons: no tool reaches them.
 */
export class Whitelist implements Toolbox {
  /** Set when the saved list can't be read. Nothing can run or change until it is fixed. */
  readonly problem: string | null = null;
  private lists: Lists = { approved: [], requests: [] };
  private readonly declined = new Set<string>();
  private readonly untold: string[] = [];

  constructor(private readonly options: WhitelistOptions) {
    if (!existsSync(options.file)) return;
    try {
      this.lists = read(readFileSync(options.file, "utf8"));
    } catch (error) {
      this.problem = `No commands can be used, because the saved whitelist is damaged: ${(error as Error).message}`;
    }
  }

  readonly tools: Tool[] = [
    { name: "list_commands", description: "See the approved commands and your open requests.", parameters: object({}, []) },
    {
      name: "run_command",
      description: "Run one command from the user's whitelist.",
      parameters: object({ name: text(60, "The command's exact name") }, ["name"]),
    },
    {
      name: "request_command",
      description:
        "Ask the user to add a command to the whitelist. This runs nothing. They see exactly what you send and decide in the app, not in chat. " +
        "Ask for the narrowest command that does the job, and only when the user wants something you can't do yet. " +
        "Give either a program with its arguments, or a link to open.",
      parameters: object(
        {
          name: text(60, "A short name, such as: open notepad"),
          description: text(200, "What it does, in plain words"),
          why: text(300, "Why you need it"),
          program: text(260, "The program's full Windows path, such as C:\\Windows\\System32\\notepad.exe"),
          arguments: { type: "array", maxItems: 20, items: { type: "string", maxLength: 500 } },
          link: text(500, "An https address or an app link, such as spotify:"),
        },
        ["name", "description", "why"],
      ),
    },
  ];

  about(): string {
    const { approved } = this.lists;
    return (
      "The user keeps a whitelist of commands you may run on their PC. You can't change it. If they want something that isn't on it, " +
      "request it, tell them it's waiting in the app, and carry on. Their yes in chat doesn't approve it. If they decline, accept that. " +
      (approved.length ? `On it now:\n${approved.map(describe).join("\n")}` : "It is empty now.")
    );
  }

  /** What the user decided since the character last heard. */
  news(): string[] {
    return this.untold.splice(0);
  }

  async call(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    if (this.problem) return no("The whitelist can't be read, so no command can be used. The user has been told.");
    if (name === "run_command") return this.run(args.name);
    if (name === "request_command") return this.request(args);
    const { approved, requests } = this.lists;
    const lines = [...approved.map(describe), ...requests.map((request) => `${describe(request)} (waiting for the user)`)];
    return { ok: true, text: lines.join("\n") || "Nothing yet." };
  }

  /** For the app's screen. */
  show(): Lists {
    return structuredClone(this.lists);
  }

  /** The user pressed a button on a request. */
  decide(id: string, approve: boolean): void {
    const request = this.lists.requests.find((one) => one.id === id);
    if (!request) throw new Error("That request is gone.");
    const { name, description, action } = request;
    this.save({
      approved: approve ? [...this.lists.approved, { name, description, action }] : this.lists.approved,
      requests: this.lists.requests.filter((one) => one !== request),
    });
    if (!approve) this.declined.add(JSON.stringify(action));
    this.untold.push(`The user ${approve ? "approved" : "declined"} your request for "${name}".`);
    this.report(approve ? "approved" : "declined", request);
  }

  /** The user took a command off the list. */
  remove(name: string): void {
    const command = this.lists.approved.find((one) => one.name === name);
    if (!command) throw new Error("That command is gone already.");
    this.save({ ...this.lists, approved: this.lists.approved.filter((one) => one !== command) });
    this.untold.push(`The user removed "${name}" from the whitelist.`);
    this.report("removed", command);
  }

  private async run(name: unknown): Promise<ToolResult> {
    const command = this.lists.approved.find((one) => one.name === name);
    if (!command) {
      this.options.record({ event: "refused", name: String(name).slice(0, 100) });
      return no("That isn't on the whitelist, so nothing ran. You can request it.");
    }
    const { action } = command;
    if ("run" in action && this.options.canChange(action.run[0]!)) {
      this.options.record({ event: "refused", name: command.name, action, detail: "The program is in a folder the character can change." });
      return no("That program is in a folder you can change, so it can't be run.");
    }
    try {
      const result = await this.options.carryOut(action);
      this.options.record({ event: "ran", name: command.name, action, detail: result });
      return { ok: true, text: result };
    } catch (error) {
      this.options.record({ event: "failed", name: command.name, action, detail: (error as Error).message });
      return no("Windows couldn't do it.");
    }
  }

  private request(args: Record<string, unknown>): ToolResult {
    const { approved, requests } = this.lists;
    let request: Request;
    try {
      const { program, arguments: rest, link } = args;
      if ((program === undefined) === (link === undefined)) throw new Error("Give either a program or a link.");
      if (link !== undefined && rest !== undefined) throw new Error("A link takes no arguments.");
      if (rest !== undefined && !Array.isArray(rest)) throw new Error("Give the arguments as a list.");
      request = {
        id: randomUUID(),
        ...checkCommand({
          name: args.name,
          description: args.description,
          action: link === undefined ? { run: [program, ...((rest as unknown[]) ?? [])] } : { open: link },
        }),
        why: checkText("why", args.why, 300),
      };
    } catch (error) {
      return no(`Not requested. ${(error as Error).message}`);
    }
    if ([...approved, ...requests].some((one) => one.name.toLowerCase() === request.name.toLowerCase()))
      return no("There is already a command or request with that name.");
    if (this.declined.has(JSON.stringify(request.action))) return no("The user already declined exactly this. Don't ask again.");
    if (requests.length >= MAX_REQUESTS) return no("Too many requests are waiting. Let the user decide on those first.");
    this.save({ approved, requests: [...requests, request] });
    this.report("requested", request);
    return { ok: true, text: "Requested. Nothing has run. The user will decide in the app." };
  }

  private report(event: string, { name, action }: Command): void {
    this.options.record({ event, name, action });
    this.options.changed();
  }

  private save(lists: Lists): void {
    if (this.problem) throw new Error(this.problem);
    save(this.options.file, lists);
    this.lists = lists;
  }
}

const no = (text: string): ToolResult => ({ ok: false, text });
const describe = ({ name, description }: Command): string => `- ${name}: ${description}`;

function read(json: string): Lists {
  const { approved, requests } = JSON.parse(json) as Lists;
  return {
    approved: approved.map(checkCommand),
    requests: requests.map((request) => ({
      id: checkText("id", request.id, 60),
      ...checkCommand(request),
      why: checkText("why", request.why, 300),
    })),
  };
}

function checkCommand({ name, description, action }: { name: unknown; description: unknown; action: unknown }): Command {
  return {
    name: checkText("name", name, 60),
    description: checkText("description", description, 200),
    action: checkAction(action as Partial<{ run: unknown[]; open: unknown }>),
  };
}

function checkAction({ run, open }: Partial<{ run: unknown[]; open: unknown }>): Action {
  if (run === undefined) return { open: checkLink(checkText("link", open, 500)) };
  if (!Array.isArray(run) || run.length > 21) throw new Error("There are too many arguments.");
  const [program, ...rest] = run;
  return {
    run: [checkProgram(checkText("program", program, 260)), ...rest.map((one) => checkText("argument", one, 500, true))],
  };
}

/** Plain visible text only, so what the user reads on the approval screen is what they get. */
function checkText(what: string, given: unknown, most: number, mayBeEmpty = false): string {
  if (typeof given !== "string" || (!mayBeEmpty && !given.trim())) throw new Error(`The ${what} is missing.`);
  if (given.length > most) throw new Error(`The ${what} is longer than ${most} characters.`);
  // Control and formatting characters, odd spaces and line breaks can hide or reorder text.
  if (/[\p{C}\p{Zl}\p{Zp}]|(?! )\p{Zs}|\p{Default_Ignorable_Code_Point}/u.test(given))
    throw new Error(`The ${what} has hidden or unusual characters in it.`);
  return given;
}

function checkProgram(path: string): string {
  const windows = /^[a-z]:\\/i.test(path) && !path.includes("/") && win32.normalize(path) === path && !path.slice(2).includes(":");
  // For running the app and its tests outside Windows.
  const other = process.platform !== "win32" && path.startsWith("/") && posix.normalize(path) === path;
  if (!windows && !other) throw new Error("The program needs its full path on this PC, such as C:\\Windows\\System32\\notepad.exe.");
  if (windows && !/\.exe$/i.test(path)) throw new Error("The program must be an .exe file.");
  return path;
}

function checkLink(link: string): string {
  if (!URL.canParse(link)) throw new Error("That isn't a full link.");
  const { protocol, href, username, password } = new URL(link);
  if (/^[a-z]:/i.test(link) && protocol.length === 2) throw new Error("That is a path, not a link.");
  if (["file:", "http:", "javascript:", "data:", "vbscript:"].includes(protocol))
    throw new Error(`Links that start with ${protocol} aren't allowed.`);
  if (username || password) throw new Error("The link has a sign-in in it.");
  return href;
}
