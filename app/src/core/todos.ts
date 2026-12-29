import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync } from "node:fs";
import { isQuiet, MINUTE, nextTime, patience, readTime, REPEATS, writeTime, type CheckIns, type Repeat } from "./check-ins.ts";
import { save } from "./save.ts";
import type { Tool, Toolbox, ToolResult } from "./tools.ts";

/** Something the user has to do. Times are milliseconds since 1970. */
export interface Todo {
  id: string;
  title: string;
  due: number | null;
  repeat: Repeat;
  /** When it was done, or was done last if it repeats. */
  doneAt: number | null;
  done: boolean;
  /** When to ask about it next. */
  next: number;
  /** Whether someone chose that moment, so it isn't put off to keep check-ins apart. */
  chosen: boolean;
  /** How often the character has asked since it was last due or put off. */
  asked: number;
}

/** What can be changed about one. The time is local, such as "2026-12-31T18:00", and empty for none. */
export interface TodoChange {
  title?: string;
  due?: string;
  repeat?: string;
}

export interface TodosOptions {
  file: string;
  settings(): CheckIns;
  /** Whether the user is at the PC. */
  present(): boolean;
  changed(): void;
  now?(): number;
}

const MAX_OPEN = 100;
const MAX_DONE = 50;
const MAX_TITLE = 200;

const object = (properties: Record<string, object>, required: string[]) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const id = { type: "string", description: "The to-do's id" };
const title = { type: "string", maxLength: MAX_TITLE, description: "What to do, in a few words" };
const due = { type: "string", description: 'When it is due, in the user\'s local time, such as "2026-12-31T18:00". Empty for no time' };
const repeat = { type: "string", enum: [...REPEATS], description: "Needs a time. The next one comes once this one is done" };

/**
 * The user's to-do list, and when the character asks about it. The app decides
 * the moment, so nothing is asked of the brain until there is a reason to speak.
 */
export class Todos implements Toolbox {
  /** Set when the saved list can't be read. */
  readonly problem: string | null = null;
  private list: Todo[] = [];
  private pausedUntil = 0;
  private lastCheck = 0;
  /** The user asked for a check-in right now. */
  private wanted = false;
  /** Whether the user changed the list since the character last saw it. */
  private unseen = false;

  constructor(private readonly options: TodosOptions) {
    const { file } = options;
    if (!existsSync(file)) return;
    try {
      const { list, pausedUntil, lastCheck } = JSON.parse(readFileSync(file, "utf8"));
      if (!Array.isArray(list)) throw new Error("There is no list in it.");
      Object.assign(this, { list, pausedUntil: pausedUntil ?? 0, lastCheck: lastCheck ?? 0 });
    } catch (error) {
      renameSync(file, `${file}.damaged`);
      this.problem = `The to-do list is damaged, so it starts empty. The old file is kept as todos.json.damaged. ${(error as Error).message}`;
    }
  }

  readonly tools: Tool[] = [
    { name: "list_todos", description: "See the user's to-do list as it is now.", parameters: object({}, []), unasked: true },
    { name: "add_todo", description: "Put something on the user's to-do list. You ask about it when it is due.", parameters: object({ title, due, repeat }, ["title"]) },
    {
      name: "change_todo",
      description: "Change a to-do. Leave out what stays the same.",
      parameters: object({ id, title, due, repeat, done: { type: "boolean", description: "True only when the user says it is done" } }, ["id"]),
    },
    {
      name: "ask_later",
      description: "Choose when you ask about a to-do again, such as when the user needs more time. When it is due stays the same.",
      parameters: object({ id, minutes: { type: "integer", minimum: 1, maximum: 10080 } }, ["id", "minutes"]),
    },
    { name: "remove_todo", description: "Take a to-do off the list without it being done.", parameters: object({ id }, ["id"]) },
    {
      name: "pause_check_ins",
      description: "Stop asking about to-dos for a while, when the user wants to be left alone. 0 starts again.",
      parameters: object({ minutes: { type: "integer", minimum: 0, maximum: 10080 } }, ["minutes"]),
    },
  ];

  about(): string {
    this.unseen = false;
    return (
      "You keep the user's to-do list with them, and it's your job to see that things get done. Add what they say they have to do when they want it on the list, " +
      "with a time if they gave one. The app tells you when to check in, so never promise to do it at a moment that isn't on the list. " +
      "Mark something done only when they say it is. If they need more time, use ask_later. They see and change the same list under To-do in the app.\n" +
      `${this.options.settings().on ? "" : "The user has turned check-ins off, so you won't be told to ask. "}${this.overview()}`
    );
  }

  /** The to-dos to ask about right now. */
  get ready(): Todo[] {
    const now = this.now();
    const settings = this.options.settings();
    const open = this.list.filter(({ done }) => !done);
    if (this.wanted) return open;
    if (!settings.on || now < this.pausedUntil || !this.options.present()) return [];
    const quiet = isQuiet(now, settings);
    const apart = now - this.lastCheck >= settings.again * MINUTE;
    return open.filter(({ next, chosen }) => next <= now && (chosen ? !quiet || isQuiet(next, settings) : !quiet && apart));
  }

  pressing(): boolean {
    return this.ready.length > 0;
  }

  news(): string[] {
    const news: string[] = [];
    if (this.unseen) news.push(`The user changed their to-do list. ${this.overview()}`);
    this.unseen = false;
    const { ready } = this;
    if (!ready.length) return news;
    const now = this.now();
    const lines = ready.map((todo) => {
      const before = todo.asked;
      todo.asked++;
      // Trying it out leaves the real moment as it was.
      if (todo.next <= now) Object.assign(todo, { next: now + patience(todo.asked, this.options.settings()), chosen: false });
      return `${this.line(todo)}. ${before ? `You have asked ${before === 1 ? "once" : `${before} times`} already` : "You haven't asked yet"}.`;
    });
    this.lastCheck = now;
    this.wanted = false;
    this.save();
    news.push(
      `Time to check in on the user's to-dos:\n${lines.join("\n")}\n` +
        "Remind them of what is due, or ask whether it's done, in one or two sentences and in your own way. The more often you had to ask, the less patient you may be.",
    );
    return news;
  }

  async call(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    try {
      return { ok: true, text: this.carryOut(name, args) };
    } catch (error) {
      return { ok: false, text: (error as Error).message };
    }
  }

  private carryOut(name: string, args: Record<string, unknown>): string {
    const minutes = Number(args.minutes);
    const unseen = this.unseen;
    try {
      switch (name) {
        case "list_todos":
          return this.overview();
        case "add_todo":
          return `Added: ${this.line(this.add(args))}`;
        case "change_todo": {
          this.change(String(args.id), args);
          if (typeof args.done === "boolean") this.finish(String(args.id), args.done);
          return `Now: ${this.line(this.find(String(args.id)))}`;
        }
        case "ask_later":
          this.later([String(args.id)], minutes);
          return `You'll ask again at ${clock(this.find(String(args.id)).next)}.`;
        case "remove_todo":
          this.remove(String(args.id));
          return "Removed.";
        default:
          this.pause(minutes);
          return minutes ? `Check-ins are paused until ${clock(this.pausedUntil)}.` : "Check-ins are on again.";
      }
    } finally {
      // The character did it, so it is no news to them.
      this.unseen = name === "list_todos" ? false : unseen;
    }
  }

  /** For the app's screen: what is due first comes first, then what has no time, then what is done. */
  show(): { list: Todo[]; pausedUntil: number } {
    const place = ({ done, due, doneAt }: Todo) => (done ? 1e15 - doneAt! / 1e3 : (due ?? 1e14));
    return { list: structuredClone(this.list).sort((a, b) => place(a) - place(b)), pausedUntil: this.pausedUntil };
  }

  add(given: TodoChange): Todo {
    if (this.list.filter(({ done }) => !done).length >= MAX_OPEN) throw new Error("The list is full. Finish or remove something first.");
    const todo: Todo = { id: randomUUID().slice(0, 8), title: "", due: null, repeat: "once", doneAt: null, done: false, next: 0, chosen: false, asked: 0 };
    this.apply(todo, { title: "", due: "", ...given });
    this.list.push(todo);
    this.edited();
    return todo;
  }

  change(id: string, given: TodoChange): void {
    this.apply(this.find(id), given);
    this.edited();
  }

  finish(id: string, done = true): void {
    const todo = this.find(id);
    if (todo.done === done && todo.repeat === "once") return;
    if (done) todo.doneAt = this.now();
    if (todo.repeat !== "once" && todo.due !== null) {
      if (!done) throw new Error("It is on the list already, for its next time.");
      this.plan(todo, nextTime(todo.due, todo.repeat, this.now()));
    } else {
      todo.done = done;
      if (!done) this.plan(todo, todo.due);
    }
    const old = this.list.filter((one) => one.done).sort((a, b) => b.doneAt! - a.doneAt!).slice(MAX_DONE);
    this.list = this.list.filter((one) => !old.includes(one));
    this.edited();
  }

  remove(id: string): void {
    const todo = this.find(id);
    this.list = this.list.filter((one) => one !== todo);
    this.edited();
  }

  /** Ask about these again after some minutes. */
  later(ids: string[], minutes: number): void {
    const next = this.now() + span(minutes, 1) * MINUTE;
    for (const id of ids) {
      const todo = this.find(id);
      if (todo.done) throw new Error("That is done already.");
      Object.assign(todo, { next, chosen: true });
    }
    this.save();
  }

  /** Leave the user alone for some minutes. 0 ends that. */
  pause(minutes: number): void {
    this.pausedUntil = minutes === 0 ? 0 : this.now() + span(minutes, 1) * MINUTE;
    this.save();
  }

  /** Ask about everything on the list now, whatever the settings say. */
  checkNow(): void {
    if (this.list.every(({ done }) => done)) throw new Error("Put something on the list first.");
    this.wanted = true;
    this.options.changed();
  }

  private apply(todo: Todo, given: TodoChange): void {
    const name = given.title === undefined ? todo.title : String(given.title).replace(/\s+/g, " ").trim();
    if (!name || name.length > MAX_TITLE) throw new Error(`Say what to do, in at most ${MAX_TITLE} characters.`);
    // Leaving the time as it was must not start it over. Seconds don't show in the form.
    const same = given.due === undefined || given.due === (todo.due === null ? "" : writeTime(todo.due));
    const time = same ? todo.due : given.due === "" ? null : readTime(String(given.due));
    if (!same && given.due !== "" && time === null) throw new Error('Give the time as "2026-12-31T18:00".');
    // This minute is still fine.
    if (!same && time !== null && time < this.now() - MINUTE) throw new Error(`That time is over. It is ${clock(this.now())} now.`);
    const repeats = (given.repeat ?? todo.repeat) as Repeat;
    if (!REPEATS.includes(repeats)) throw new Error(`It can repeat ${REPEATS.join(", ")}.`);
    if (repeats !== "once" && time === null) throw new Error("Something that repeats needs a time.");
    Object.assign(todo, { title: name, repeat: repeats });
    if (!same || !todo.next) this.plan(todo, time);
    if (!same) todo.done = false;
  }

  /** Set when it is due, and start asking from there. */
  private plan(todo: Todo, due: number | null): void {
    const next = due ?? this.now() + this.options.settings().first * 60 * MINUTE;
    Object.assign(todo, { due, next, chosen: due !== null, asked: 0 });
  }

  private find(id: string): Todo {
    const todo = this.list.find((one) => one.id === id);
    if (!todo) throw new Error("There is no to-do with that id.");
    return todo;
  }

  private overview(): string {
    const open = this.show().list.filter(({ done }) => !done);
    return open.length ? `On the list:\n${open.map((todo) => this.line(todo)).join("\n")}` : "There is nothing on it now.";
  }

  private line({ id, title, due, repeat, done }: Todo): string {
    const when = due === null ? "no time set" : `due ${clock(due)}${!done && due < this.now() ? ", which is over" : ""}`;
    // A title can't pretend to be the app.
    return `- "${title.replace(/</g, "‹")}" (id ${id}), ${done ? "done" : when}${repeat === "once" ? "" : `, ${repeat}`}`;
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  private edited(): void {
    this.unseen = true;
    if (this.list.every(({ done }) => done)) this.wanted = false;
    this.save();
  }

  private save(): void {
    const { list, pausedUntil, lastCheck } = this;
    save(this.options.file, { list, pausedUntil, lastCheck });
    this.options.changed();
  }
}

/** Such as "Tue Dec 29 2026 18:00". */
const clock = (time: number) => new Date(time).toString().slice(0, 21);

function span(minutes: number, least: number): number {
  if (!Number.isFinite(minutes) || minutes < least || minutes > 10080) throw new Error("Give a number of minutes, up to a week.");
  return minutes;
}
