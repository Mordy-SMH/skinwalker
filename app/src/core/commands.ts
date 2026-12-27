import type { Tool } from "./tools.ts";

/** commands.json: everything the character may do on this PC. Only the user edits it. */
export interface CommandList {
  commands: Command[];
}

export interface Command {
  name: string;
  description: string;
  /** "run" does it straight away. "ask" needs a yes from the user every time. */
  approval: "run" | "ask";
  values?: Record<string, Value>;
  /** A program's full path and its arguments. `{name}` stands for a value. No shell is involved. */
  run?: string[];
  /** Or something for Windows to open: a web address, an app link such as `spotify:`, or a full path. */
  open?: string;
}

export type Value =
  /** One of these names. Each stands for the text on its right. */
  | { choices: Record<string, string> }
  /** A whole number. */
  | { min: number; max: number }
  /** Any https web address. */
  | { type: "url" };

/** A request that passed every check, ready to carry out. */
export type Action = { run: string[] } | { open: string };

export class ListError extends Error {}

const PLACEHOLDER = /\{(\w+)\}/g;
const FULL_PATH = /^([a-z]:\\|\/)/i;
const LINK = /^[a-z][a-z0-9+.-]+:/i;

export const isFullPath = (text: string): boolean => FULL_PATH.test(text);

/** Check a command list strictly. One mistake refuses the whole list, so nothing runs by accident. */
export function readCommands(json: string): Command[] {
  let list: Partial<CommandList>;
  try {
    list = JSON.parse(json);
  } catch (error) {
    throw new ListError(`it isn't valid JSON. ${(error as Error).message}`);
  }
  if (!Array.isArray(list?.commands)) throw new ListError('it needs a "commands" list.');
  const names = new Set<string>();
  for (const command of list.commands) {
    check(command);
    if (names.has(command.name)) throw new ListError(`"${command.name}" is listed twice.`);
    names.add(command.name);
  }
  return list.commands;
}

function check(command: Command): void {
  const { name, description, approval, values = {}, run, open, ...extra } = command;
  const fail = (problem: string): never => {
    throw new ListError(`"${name ?? "a command with no name"}" ${problem}`);
  };
  if (typeof name !== "string" || !/^[a-z][a-z0-9_]{0,40}$/.test(name))
    fail("needs a name made of lowercase letters, digits and underscores.");
  if (typeof description !== "string" || !description) fail("needs a description.");
  if (approval !== "run" && approval !== "ask") fail('needs "approval" set to "run" or "ask".');
  if (Object.keys(extra).length) fail(`has unknown settings: ${Object.keys(extra).join(", ")}.`);

  for (const [key, value] of Object.entries(values)) {
    if ("choices" in value) {
      const texts = Object.values(value.choices);
      if (!texts.length || !texts.every((text) => typeof text === "string")) fail(`has no usable choices for ${key}.`);
    } else if ("type" in value) {
      if (value.type !== "url") fail(`has an unknown type for ${key}.`);
    } else if (!Number.isInteger(value.min) || !Number.isInteger(value.max) || value.min > value.max)
      fail(`needs whole numbers for the min and max of ${key}.`);
  }

  if ((run === undefined) === (open === undefined)) fail('needs either "run" or "open".');
  const parts = run ?? [open!];
  if (!Array.isArray(parts) || !parts.length || !parts.every((part) => typeof part === "string"))
    fail('needs "run" as a list of text.');
  for (const part of parts)
    for (const [, key] of part.matchAll(PLACEHOLDER)) if (!(key! in values)) fail(`uses {${key}} without listing its values.`);

  if (run && !/^(\{\w+\}|[^{}]*)$/.test(parts[0]!)) fail("must spell out its whole program, or take it from choices.");
  // What gets started or opened must be spelled out in the list, never made up by the brain.
  for (const target of targets(parts[0]!, values)) {
    if (run && !isFullPath(target)) fail(`needs the program's full path, not "${target}".`);
    if (open && !isFullPath(target) && !LINK.test(target)) fail(`can't open "${target}". Use a full path or a link.`);
  }
}

/** Every text the first part of a command can turn into. */
function targets(part: string, values: Record<string, Value>): string[] {
  const whole = /^\{(\w+)\}$/.exec(part);
  const value = whole && values[whole[1]!];
  if (!value) return [part];
  if ("choices" in value) return Object.values(value.choices);
  return "type" in value ? ["https://example.com"] : ["a number"];
}

/** How the brain sees a command: a name and its allowed values, not what happens underneath. */
export function toTool({ name, description, approval, values = {} }: Command): Tool {
  const properties = Object.fromEntries(
    Object.entries(values).map(([key, value]) => [
      key,
      "choices" in value
        ? { type: "string", enum: Object.keys(value.choices) }
        : "type" in value
          ? { type: "string", description: "A full https:// address" }
          : { type: "integer", minimum: value.min, maximum: value.max },
    ]),
  );
  return {
    name,
    description: approval === "ask" ? `${description} The user is asked first and may say no.` : description,
    parameters: { type: "object", properties, required: Object.keys(properties), additionalProperties: false },
  };
}

/** Turn a request into an action, or throw if any part of it is not on the list. */
export function resolve(command: Command, args: Record<string, unknown>): Action {
  const values = command.values ?? {};
  for (const key of Object.keys(args))
    if (!Object.hasOwn(values, key)) throw new ListError(`${command.name} has no value called ${key}.`);
  const filled = new Map(Object.entries(values).map(([key, value]) => [key, fill(key, value, args[key])]));
  const insert = (part: string) => part.replace(PLACEHOLDER, (_, key: string) => filled.get(key)!);
  return command.run ? { run: command.run.map(insert) } : { open: insert(command.open!) };
}

function fill(key: string, value: Value, given: unknown): string {
  if ("choices" in value) {
    if (typeof given === "string" && Object.hasOwn(value.choices, given)) return value.choices[given]!;
    throw new ListError(`${key} must be one of: ${Object.keys(value.choices).join(", ")}.`);
  }
  if ("type" in value) {
    const url = typeof given === "string" && URL.canParse(given) ? new URL(given) : null;
    if (url?.protocol === "https:" && !url.username && !url.password) return url.href;
    throw new ListError(`${key} must be a full https:// address.`);
  }
  if (Number.isInteger(given) && (given as number) >= value.min && (given as number) <= value.max) return String(given);
  throw new ListError(`${key} must be a whole number from ${value.min} to ${value.max}.`);
}
