import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Message } from "./brain.ts";
import { kindOf } from "./pictures.ts";
import { save } from "./save.ts";

const MAX_TITLE = 80;
const UNTITLED = "New chat";

/** A chat as the list shows it. */
export interface ChatInfo {
  id: string;
  title: string;
  /** When it last changed, in milliseconds. */
  at: number;
}

export interface ChatList {
  /** The chat on screen. */
  open: string;
  /** The latest first. A new chat joins once something is said in it. */
  all: ChatInfo[];
}

/** A picture's address: the chat it is in, and its file in that chat's folder. */
const ADDRESS = /^[\w-]+\/[\w-]+\.(png|jpg)$/;

/** One conversation, kept in a file with a message on each line. Its pictures are in a folder of the same name. */
export class Chat {
  /** The name the user gave it, if any. */
  name = "";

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
    const [message] = this.messages;
    const first = message ? message.text.replace(/\s+/g, " ").trim() || "Picture" : UNTITLED;
    const title = this.name || (first.length > MAX_TITLE ? `${first.slice(0, MAX_TITLE - 1)}…` : first);
    return { id: this.id, title, at: this.at };
  }

  add(message: Message): void {
    this.messages.push(message);
    this.at = Date.now();
    appendFileSync(this.file, `${JSON.stringify(message)}\n`);
    this.changed();
  }

  /** Keep pictures with this chat. Returns their addresses, for a message. */
  keep(pictures: Uint8Array[]): string[] {
    const folder = this.file.slice(0, -".jsonl".length);
    if (pictures.length) mkdirSync(folder, { recursive: true });
    return pictures.map((picture) => {
      const name = `${randomUUID()}.${kindOf(picture) === "png" ? "png" : "jpg"}`;
      writeFileSync(join(folder, name), picture);
      return `${this.id}/${name}`;
    });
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
  /** Holds the chats, and the pictures under their addresses. */
  readonly folder: string;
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

    const { open, names } = this.readIndex();
    for (const file of readdirSync(this.folder)) {
      if (!file.endsWith(".jsonl")) continue;
      const id = file.slice(0, -".jsonl".length);
      const messages = readFileSync(this.file(id), "utf8").split("\n").flatMap(parse);
      if (!messages.length) continue;
      const chat = this.make(id, messages, statSync(this.file(id)).mtimeMs);
      if (typeof names[id] === "string") chat.name = names[id];
      this.chats.set(id, chat);
    }
    this.current = this.chats.get(open) ?? this.latest();
  }

  get open(): Chat {
    return this.current;
  }

  list(): ChatList {
    const all = [...this.chats.values(), this.current].filter((chat, i, list) => !chat.empty && list.indexOf(chat) === i);
    return { open: this.current.id, all: all.map((chat) => chat.info).sort((a, b) => b.at - a.at) };
  }

  /** Open an empty chat. It leaves no file behind if nothing is said in it. */
  start(): void {
    if (!this.current.empty) this.show(this.make(randomUUID()));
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
    rmSync(join(this.folder, id), { recursive: true, force: true });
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

  private readIndex(): { open: string; names: Record<string, unknown> } {
    try {
      const { open, names } = JSON.parse(readFileSync(this.indexFile, "utf8"));
      return { open, names: names ?? {} };
    } catch {
      // Missing or damaged. The chats themselves are still there, named after their first message.
      return { open: "", names: {} };
    }
  }

  private saveIndex(): void {
    const named = [...this.chats.values()].filter((chat) => chat.name);
    save(this.indexFile, { open: this.current.id, names: Object.fromEntries(named.map(({ id, name }) => [id, name])) });
  }
}

/** Skip a line that was cut off by a crash. */
function parse(line: string): Message[] {
  try {
    const { from, text, pictures } = JSON.parse(line) as Message;
    if (typeof text !== "string" || (from !== "user" && from !== "character")) return [];
    const kept = Array.isArray(pictures) ? pictures.filter((one) => typeof one === "string" && ADDRESS.test(one)) : [];
    return [{ from, text, ...(kept.length && { pictures: kept }) }];
  } catch {
    return [];
  }
}
