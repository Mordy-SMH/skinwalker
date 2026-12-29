import type { Animations } from "./core/animations.ts";
import type { Limit, Message, Model } from "./core/brain.ts";
import type { CheckIns } from "./core/check-ins.ts";
import type { ChatList } from "./core/chats.ts";
import type { Look, Seen } from "./core/files.ts";
import type { Folder } from "./core/folders.ts";
import type { Heard } from "./core/listener.ts";
import type { Part } from "./core/narrator.ts";
import type { ProjectInfo } from "./core/projects.ts";
import type { Point } from "./core/spot.ts";
import type { AgentSettings, Task } from "./core/tasks.ts";
import type { Thinking } from "./core/thinking.ts";
import type { Todo, TodoChange } from "./core/todos.ts";
import type { Lists } from "./core/whitelist.ts";
import type { Provider } from "./main/agents.ts";
import type { EarsStatus } from "./main/ears.ts";
import type { VoiceStatus } from "./main/voice.ts";

/** What a page needs to show the character. */
export interface ShownCharacter {
  name: string;
  url: string;
  animations: Animations;
}

export interface State {
  /** Null when no character could be loaded. */
  character: ShownCharacter | null;
  /** Anything the user has to fix, in words. */
  problems: string[];
  signedIn: boolean;
  access: Access;
  agents: Agents;
  todos: Todos;
  projects: ProjectInfo[];
  /** Whether there is something the character should speak up about. */
  pressing: boolean;
  voice: VoiceStatus;
  microphone: EarsStatus;
  chats: ChatList;
  /** What was said in the open chat. */
  history: Message[];
}

/** What the character's agents do, and how they are set up. */
export interface Agents {
  /** The latest first. */
  tasks: Task[];
  settings: AgentSettings;
  providers: Provider[];
}

/** The user's to-do list, and when the character asks about it. */
export interface Todos {
  /** In the order to show them. */
  list: Todo[];
  /** Milliseconds since 1970. In the past when check-ins aren't paused. */
  pausedUntil: number;
  settings: CheckIns;
}

/** What a change to the chats led to. */
export interface Shown {
  chats: ChatList;
  /** What went wrong, in words. */
  problem?: string;
  /** What was said in the chat that is open now, if that is another one than before. */
  history?: Message[];
}

export interface Models {
  list: Model[];
  model: string;
  effort: string;
}

/** A file as the page sends it. Preload finds out where it is. */
export interface SentFile {
  file: File;
  seconds?: number;
  width?: number;
  height?: number;
}

/** What the character may do on the PC. */
export interface Access extends Lists {
  folders: Folder[];
}

/** Everything the page can do. Preload puts it on `window.skinwalker`. */
export interface Bridge {
  state(): Promise<State>;
  /** These two resolve to an error message, or null if all went well. */
  signIn(): Promise<string | null>;
  /** The pictures are PNG or JPEG. The other files have to be on the PC. */
  say(text: string, pictures: Uint8Array[], files: SentFile[]): Promise<string | null>;
  /** What `onLook` asked for, or what went wrong. */
  looked(id: number, seen: Seen | string): void;
  /** Let the character speak up about what came up. Resolves like `say`. */
  tellNews(): Promise<string | null>;
  /** Cut a reply short, and the voice too. */
  stop(): Promise<void>;
  /** These three can open another chat, which cuts a reply short. A new one can start in a project. */
  newChat(project?: string): Promise<Shown>;
  openChat(id: string): Promise<Shown>;
  deleteChat(id: string): Promise<Shown>;
  /** An empty name brings back the chat's first words. */
  renameChat(id: string, name: string): Promise<Shown>;
  /** An empty project takes it out of the one it is in. */
  moveChat(id: string, project: string): Promise<Shown>;
  /** Asked fresh each time, because the user can change the files outside the app. */
  projects(): Promise<ProjectInfo[]>;
  /** Resolves to the new project's id, or to what went wrong. */
  addProject(name: string): Promise<{ id: string } | { problem: string }>;
  // These resolve to an error message or null.
  changeProject(id: string, project: { name: string; instructions: string }): Promise<string | null>;
  /** Its files go to the recycle bin, and its chats stay. */
  removeProject(id: string): Promise<string | null>;
  /** Shows the system's picker, for files or for a folder, and copies what the user picks. */
  addProjectFiles(id: string, kind: "files" | "folder"): Promise<string | null>;
  removeProjectFile(id: string, path: string): Promise<string | null>;
  /** Opens the file, or shows it in its folder if it could run. */
  openProjectFile(id: string, path: string): Promise<string | null>;
  /** Opens the folder with the files, or the one with versions that were replaced. */
  showProjectFiles(id: string, which: "files" | "earlier"): Promise<string | null>;
  addTodo(todo: TodoChange): Promise<string | null>;
  changeTodo(id: string, todo: TodoChange): Promise<string | null>;
  finishTodo(id: string, done: boolean): Promise<string | null>;
  removeTodo(id: string): Promise<string | null>;
  /** No questions for some minutes. 0 ends that. */
  pauseCheckIns(minutes: number): Promise<string | null>;
  useCheckIns(settings: CheckIns): Promise<string | null>;
  /** Have the character ask about everything on the list after some seconds, whatever the settings say. */
  tryCheckIn(seconds: number): Promise<string | null>;
  /** What the user can switch to, asked fresh each time, and what is in use. Null if Codex can't say. */
  models(): Promise<Models | null>;
  /** Used from the next message on. */
  useModel(model: string, effort: string): Promise<Models | null>;
  /** How much of the ChatGPT plan is used, asked fresh each time. Null if ChatGPT can't say. */
  limits(): Promise<Limit[] | null>;
  useVoice(on: boolean): Promise<void>;
  useMicrophone(on: boolean): Promise<void>;
  /** What the microphone hears, or null to drop a message that isn't over. */
  hear(samples: Float32Array | null): void;
  // Only the buttons on the Access screen use these. They also resolve to an error message or null.
  decide(id: string, approve: boolean): Promise<string | null>;
  removeCommand(name: string): Promise<string | null>;
  /** Shows the system's folder picker. */
  addFolder(): Promise<string | null>;
  setFolderWrite(path: string, write: boolean): Promise<string | null>;
  removeFolder(path: string): Promise<string | null>;
  agents(): Promise<Agents>;
  /** Answer what a task's agent asked, without the character in between. Resolves to an error message or null. */
  answerTask(id: string, text: string): Promise<string | null>;
  /** Used for every task that starts from now on. */
  useAgents(settings: AgentSettings): Promise<Agents>;
  // These five resolve to an error message or null.
  /** Opens a window outside the app, where Claude Code signs in by itself. */
  signInAgents(): Promise<string | null>;
  stopTask(id: string): Promise<string | null>;
  /** Also deletes its files. */
  removeTask(id: string): Promise<string | null>;
  /** Opens the folder. */
  showTaskFiles(id: string): Promise<string | null>;
  /** Follows a "task:" link from the chat. Opens the file, or shows it in its folder if it could run. */
  followTaskLink(link: string): Promise<string | null>;
  onVoice(listener: (voice: VoiceStatus) => void): void;
  onMicrophone(listener: (microphone: EarsStatus) => void): void;
  onHeard(listener: (heard: Heard) => void): void;
  onChats(listener: (chats: ChatList) => void): void;
  onAccess(listener: (access: Access) => void): void;
  onAgents(listener: (agents: Agents) => void): void;
  onProjects(listener: (projects: ProjectInfo[]) => void): void;
  onTodos(listener: (todos: Todos) => void): void;
  /** Whether there is something to speak up about. */
  onPressing(listener: (pressing: boolean) => void): void;
  onPart(listener: (part: Part) => void): void;
  /** The character wants to see or hear a part of a file. */
  onLook(listener: (wanted: { id: number; look: Look }) => void): void;
  /** What goes on behind the reply on its way, whole each time. It is never spoken. */
  onThinking(listener: (thinking: Thinking) => void): void;
  /** Say what is left at once, without a sound. */
  onHush(listener: () => void): void;
}

/** What the character says by themselves on the desktop, where the chat can't be read. */
export interface Aside {
  /** How many to-dos it is about. One can be marked done right there. */
  todos: number;
}

/** What the character on the desktop can do. Preload puts it on `window.desktop`. */
export interface DesktopBridge {
  character(): Promise<ShownCharacter>;
  /** The character can be shown. */
  ready(): void;
  /** Whether the mouse is on the character. Everywhere else, clicks go to what is behind. */
  over(over: boolean): void;
  openChat(): void;
  showMenu(): void;
  /** Follow the mouse, which holds the character at this place in the window. */
  drag(grip: Point): void;
  drop(): void;
  /** Answer a check-in: it is done, or ask again in ten minutes. */
  answer(answer: "done" | "later"): void;
  /** Where the mouse is, from the window's corner. It can be anywhere on the screen. */
  onMouse(listener: (mouse: Point) => void): void;
  onPart(listener: (part: Part) => void): void;
  /** Say what is left at once, without a sound. */
  onHush(listener: () => void): void;
  /** Whether a reply is on its way. */
  onWaiting(listener: (waiting: boolean) => void): void;
  /** What comes next needs words on the desktop, or null when they have to go. */
  onAside(listener: (aside: Aside | null) => void): void;
}
