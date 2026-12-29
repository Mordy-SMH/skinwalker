import type { Task } from "./tasks.ts";
import { waiting } from "./waiting.ts";
import type { Lists } from "./whitelist.ts";
import type { Todo } from "./todos.ts";

/** What a character can be doing. Their animation repeats for as long as it lasts. */
export const STATES = ["idle", "quiet", "typing", "thinking", "talking"] as const;
/** Things that happen. Their animation plays once. */
export const MOMENTS = [
  "opened",
  "message_sent",
  "reply_started",
  "reply_finished",
  "touched",
  "check_in",
  "todo_done",
  "request_waiting",
  "request_approved",
  "request_declined",
  "task_started",
  "task_question",
  "task_done",
  "task_failed",
  "problem",
] as const;
export type State = (typeof STATES)[number];
export type Moment = (typeof MOMENTS)[number];

/** Animations to pick from. Null means staying as they are. */
export type Choices = (string | null)[];

/** `animations` in profile.json: which of a character's animations goes with which trigger. */
export interface Animations {
  states: Partial<Record<State, Choices>>;
  /** Also holds touches of one region, such as "touched:head". */
  moments: Record<string, Choices>;
  /** What the brain can do on purpose, by the names it gets to see. */
  gestures: Record<string, Choices>;
}

/** Read what someone wrote by hand. Mistakes are left out and described in words. */
export function readAnimations(written: unknown, regions: string[] = []): { animations: Animations; problems: string[] } {
  const problems: string[] = [];
  const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);
  const groups = written === undefined ? {} : written;
  const allowed = {
    states: (name: string) => (STATES as readonly string[]).includes(name),
    moments: (name: string) =>
      (MOMENTS as readonly string[]).includes(name) || regions.some((region) => name === `touched:${region}`),
    // The name goes inside a tag in the reply.
    gestures: (name: string) => /^\w+$/.test(name),
  };
  const read = (group: keyof Animations): Record<string, Choices> => {
    const entries = isObject(groups) ? (groups[group] ?? {}) : null;
    if (!isObject(entries)) {
      if (isObject(groups)) problems.push(`"${group}" under "animations" should be a list of names in { }.`);
      return {};
    }
    const found: Record<string, Choices> = {};
    for (const [name, value] of Object.entries(entries)) {
      const choices = Array.isArray(value) ? value : [value];
      if (!allowed[group](name)) problems.push(`"${name}" isn't a name that can go under "${group}".`);
      else if (!choices.every((one) => one === null || typeof one === "string"))
        problems.push(`"${name}" under "${group}" should be an animation's name, or a list of them.`);
      else found[name] = choices;
    }
    return found;
  };
  if (!isObject(groups)) problems.push(`"animations" should hold "states", "moments" and "gestures".`);
  else
    for (const group of Object.keys(groups))
      if (!(group in allowed)) problems.push(`"${group}" isn't a group under "animations".`);
  const animations = { states: read("states"), moments: read("moments"), gestures: read("gestures") };
  return { animations, problems };
}

/** What happened to the character's command requests between two looks at the lists. */
export function requestMoment(before: Lists, after: Lists): Moment | null {
  const known = new Set(before.requests.map(({ id }) => id));
  if (after.requests.some(({ id }) => !known.has(id))) return "request_waiting";
  if (after.requests.length === before.requests.length) return null;
  return after.approved.length > before.approved.length ? "request_approved" : "request_declined";
}

/** What happened to the character's tasks between two looks at the list. */
export function taskMoment(before: Task[], after: Task[]): Moment | null {
  const was = new Map(before.map(({ id, state }) => [id, state]));
  const asked = new Set(before.map((task) => waiting(task)?.id));
  for (const task of after) {
    const { id, state } = task;
    if (!was.has(id)) return "task_started";
    if (!asked.has(waiting(task)?.id)) return "task_question";
    if (was.get(id) !== state && state === "done") return "task_done";
    if (was.get(id) !== state && state === "failed") return "task_failed";
  }
  return null;
}

/** What happened to the user's to-dos between two looks at the list. */
export function todoMoment(before: Todo[], after: Todo[]): Moment | null {
  const was = new Map(before.map((todo) => [todo.id, todo]));
  const known = after.filter(({ id }) => was.has(id));
  if (known.some(({ id, doneAt }) => (doneAt ?? 0) > (was.get(id)!.doneAt ?? 0))) return "todo_done";
  return known.some(({ id, asked }) => asked > was.get(id)!.asked) ? "check_in" : null;
}
