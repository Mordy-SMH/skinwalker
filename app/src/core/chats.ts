import { randomUUID } from "node:crypto";
import { appendFileSync, constants, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { copyFile, open, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import type { Message } from "./brain.ts";
import { kindOf as kindOfPicture } from "./pictures.ts";
import { kindOf, settle, START, type ChatFile, type FileKind, type NewFile } from "./recognize.ts";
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

/** The address of a picture or another file: the chat it is in, and its file in that chat's folder. */
const ADDRESS = /^[\w-]+\/[\w-]+\.(png|jpg)$/;
const FILE_ADDRESS = /^[\w-]+\/[\w-]+\.\w+$/;

/** One conversation, kept in a file with a message on each line. Its pictures and files are in a folder of the same name. */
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
    const [message] = this.messages;
    const first = message ? message.text.replace(/\s+/g, " ").trim() || (message.files?.[0]?.name || "Picture") : UNTITLED;
    const title = this.name || (first.length > MAX_TITLE ? `${first.slice(0, MAX_TITLE - 1)}…` : first);
    return { id: this.id, title, project: this.project, at: this.at };
  }

  add(message: Message): void {
    this.messages.push(message);
    this.at = Date.now();
    appendFileSync(this.file, `${JSON.stringify(message)}\n`);
    this.changed();
  }

  /** Keep pictures with this chat. Returns their addresses, for a message. */
  keep(pictures: Uint8Array[]): string[] {
    const folder = this.attachments(pictures.length);
    return pictures.map((picture) => {
      const name = `${randomUUID()}.${kindOfPicture(picture) === "png" ? "png" : "jpg"}`;
      writeFileSync(join(folder, name), picture);
      return `${this.id}/${name}`;
    });
  }

  /** Copy files to this chat, so that they outlive the user's own. */
  async keepFiles(files: NewFile[]): Promise<ChatFile[]> {
    const kept: ChatFile[] = [];
    for (const { path, ...about } of files) {
      try {
        const { size, start } = await look(path);
        const kind = settle(kindOf(start), { size, ...about });
        const file = kind === "other" ? "" : `${this.id}/${randomUUID()}${endingOf(about.name, kind)}`;
        if (file) await copyFile(path, join(this.attachments(1), basename(file)), constants.COPYFILE_FICLONE);
        kept.push({ file, size, kind, ...about });
      } catch (error) {
        for (const { file } of kept) if (file) await rm(join(this.attachments(1), basename(file)), { force: true });
        throw new Error(`“${about.name}” couldn't be added: ${(error as Error).message}`);
      }
    }
    return kept;
  }

  get files(): ChatFile[] {
    return this.messages.flatMap(({ files = [] }) => files);
  }

  private attachments(wanted: number): string {
    const folder = this.file.slice(0, -".jsonl".length);
    if (wanted) mkdirSync(folder, { recursive: true });
    return folder;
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

async function look(path: string): Promise<{ size: number; start: Uint8Array }> {
  const file = await open(path);
  try {
    const { size } = await file.stat();
    const { buffer, bytesRead } = await file.read(Buffer.alloc(START), 0, START, 0);
    return { size, start: buffer.subarray(0, bytesRead) };
  } finally {
    await file.close();
  }
}

/** The name can end in anything, so only a harmless ending is kept. The browser goes by it when it plays the file. */
function endingOf(name: string, kind: FileKind): string {
  if (kind === "pdf") return ".pdf";
  if (kind === "document") return ".data";
  return /\.(mp4|webm|mkv|mov|m4v|mp3|m4a|m4b|aac|wav|ogg|oga|opus|flac)$/i.exec(name)?.[0].toLowerCase() ?? (kind === "video" ? ".mp4" : ".mp3");
}

/** Skip a line that was cut off by a crash. */
function parse(line: string): Message[] {
  try {
    const { from, text, pictures, files, thinking: thoughts } = JSON.parse(line) as Message;
    if (typeof text !== "string" || (from !== "user" && from !== "character")) return [];
    const kept = Array.isArray(pictures) ? pictures.filter((one) => typeof one === "string" && ADDRESS.test(one)) : [];
    const others = Array.isArray(files) ? files.filter((one) => typeof one?.name === "string" && (one.kind === "other" ? !one.file : FILE_ADDRESS.test(one.file))) : [];
    const thinking = readThinking(thoughts);
    return [{ from, text, ...(kept.length && { pictures: kept }), ...(others.length && { files: others }), ...(thinking && { thinking }) }];
  } catch {
    return [];
  }
}
