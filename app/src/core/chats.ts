import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Message } from "./brain.ts";
import { save } from "./save.ts";
import { readThinking } from "./thinking.ts";

const MAX_TITLE = 80;
const UNTITLED = "New chat";

/** A chat as the list shows it. */
export interface ChatInfo {
  id: string;
  title: string;
  /** The project it is in, or empty. */
  project: string;
  /** When it last changed, in milliseconds. */
  at: number;
}

export interface ChatList {
  /** The chat on screen. */
  open: string;
  /** The project that the chat on screen is in, or empty. */
  project: string;
  /** The latest first. A new chat joins once something is said in it. */
  all: ChatInfo[];
}

/** One conversation, kept in a file with a message on each line. */
export class Chat {
  /** The name the user gave it, if any. */
  name = "";
  /** The project it is in, or empty. */
  project = "";

  constructor(
    readonly id: string,
    private readonly file: string,
    private readonly messages: Message[] = [],
    private at = 0,
    private readonly changed: () => void = () => {},
  ) {}

  get empty(): boolean {
    return !this.messages.length;
  }

  get info(): ChatInfo {
    const first = this.messages[0]?.text.replace(/\s+/g, " ").trim() ?? UNTITLED;
    const title = this.name || (first.length > MAX_TITLE ? `${first.slice(0, MAX_TITLE - 1)}…` : first);
    return { id: this.id, title, project: this.project, at: this.at };
  }

  add(message: Message): void {
    this.messages.push(message);
    this.at = Date.now();
    appendFileSync(this.file, `${JSON.stringify(message)}\n`);
    this.changed();
  }

  /** The latest messages that fit in this many characters, oldest first. */
  recent(characters: number): Message[] {
    let start = this.messages.length;
    let left = characters;
    while (start > 0 && (left -= this.messages[start - 1]!.text.length) >= 0) start--;
    return this.messages.slice(start);
  }
}

/** Every conversation with one character. What the character remembers is kept apart, in Memory. */
export class Chats {
  private readonly chats = new Map<string, Chat>();
  private readonly folder: string;
  private readonly indexFile: string;
  private current: Chat;

  constructor(
    folder: string,
    private readonly changed: () => void = () => {},
  ) {
    this.folder = join(folder, "chats");
    this.indexFile = join(folder, "chats.json");
    mkdirSync(this.folder, { recursive: true });
    // Before there were several chats, this file held the only one.
    const only = join(folder, "chat.jsonl");
    if (existsSync(only)) renameSync(only, this.file(randomUUID()));

    const { open, names, projects } = this.readIndex();
    for (const file of readdirSync(this.folder)) {
      if (!file.endsWith(".jsonl")) continue;
      const id = file.slice(0, -".jsonl".length);
      const messages = readFileSync(this.file(id), "utf8").split("\n").flatMap(parse);
      if (!messages.length) continue;
      const chat = this.make(id, messages, statSync(this.file(id)).mtimeMs);
      if (typeof names[id] === "string") chat.name = names[id];
      if (typeof projects[id] === "string") chat.project = projects[id];
      this.chats.set(id, chat);
    }
    this.current = this.chats.get(open) ?? this.latest();
  }

  get open(): Chat {
    return this.current;
  }

  list(): ChatList {
    const all = [...this.chats.values(), this.current].filter((chat, i, list) => !chat.empty && list.indexOf(chat) === i);
    return { open: this.current.id, project: this.current.project, all: all.map((chat) => chat.info).sort((a, b) => b.at - a.at) };
  }

  /** Open an empty chat, in a project if one is given. It leaves no file behind if nothing is said in it. */
  start(project = ""): void {
    const chat = this.current.empty ? this.current : this.make(randomUUID());
    chat.project = project;
    this.show(chat);
  }

  /** Put a chat in a project, or take it out of one with an empty id. */
  move(id: string, project: string): void {
    (id === this.current.id ? this.current : this.find(id)).project = project;
    this.saveIndex();
    this.changed();
  }

  /** A project was deleted. Its chats go on without it. */
  leaveProject(project: string): void {
    for (const chat of [...this.chats.values(), this.current]) if (chat.project === project) chat.project = "";
    this.saveIndex();
    this.changed();
  }

  switchTo(id: string): void {
    this.show(this.find(id));
  }

  rename(id: string, name: string): void {
    this.find(id).name = name.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE);
    this.saveIndex();
    this.changed();
  }

  /** Delete a chat for good. If it was open, the latest of the others opens. */
  remove(id: string): void {
    const chat = this.find(id);
    rmSync(this.file(id), { force: true });
    this.chats.delete(id);
    if (chat === this.current) this.current = this.latest();
    this.saveIndex();
    this.changed();
  }

  private show(chat: Chat): void {
    this.current = chat;
    this.saveIndex();
    this.changed();
  }

  private latest(): Chat {
    return [...this.chats.values()].sort((a, b) => b.info.at - a.info.at)[0] ?? this.make(randomUUID());
  }

  private make(id: string, messages: Message[] = [], at = 0): Chat {
    const chat: Chat = new Chat(id, this.file(id), messages, at, () => {
      if (!this.chats.has(id)) {
        this.chats.set(id, chat);
        this.saveIndex();
      }
      this.changed();
    });
    return chat;
  }

  /** Ids come from the page, so only known ones ever reach a file. */
  private find(id: string): Chat {
    const chat = this.chats.get(id);
    if (!chat) throw new Error("That chat is gone.");
    return chat;
  }

  private file(id: string): string {
    return join(this.folder, `${id}.jsonl`);
  }

  private readIndex(): { open: string; names: Record<string, unknown>; projects: Record<string, unknown> } {
    try {
      const { open, names, projects } = JSON.parse(readFileSync(this.indexFile, "utf8"));
      return { open, names: names ?? {}, projects: projects ?? {} };
    } catch {
      // Missing or damaged. The chats themselves are still there, named after their first message.
      return { open: "", names: {}, projects: {} };
    }
  }

  private saveIndex(): void {
    const all = [...this.chats.values()];
    const kept = (key: "name" | "project") => Object.fromEntries(all.filter((chat) => chat[key]).map((chat) => [chat.id, chat[key]]));
    save(this.indexFile, { open: this.current.id, names: kept("name"), projects: kept("project") });
  }
}

/** Skip a line that was cut off by a crash. */
function parse(line: string): Message[] {
  try {
    const { from, text, thinking: kept } = JSON.parse(line) as Message;
    if (typeof text !== "string" || (from !== "user" && from !== "character")) return [];
    const thinking = readThinking(kept);
    return [{ from, text, ...(thinking && { thinking }) }];
  } catch {
    return [];
  }
}
