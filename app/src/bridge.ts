import type { Animations } from "./core/animations.ts";
import type { Message, Model } from "./core/brain.ts";
import type { Folder } from "./core/folders.ts";
import type { Piece } from "./core/cues.ts";
import type { Lists } from "./core/whitelist.ts";

export interface State {
  /** Null when no character could be loaded. */
  character: { name: string; url: string; animations: Animations } | null;
  /** Anything the user has to fix, in words. */
  problems: string[];
  signedIn: boolean;
  access: Access;
  history: Message[];
}

export interface Models {
  list: Model[];
  model: string;
  effort: string;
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
  say(text: string): Promise<string | null>;
  stop(): Promise<void>;
  /** What the user can switch to, asked fresh each time, and what is in use. Null if Codex can't say. */
  models(): Promise<Models | null>;
  /** Used from the next message on. */
  useModel(model: string, effort: string): Promise<Models | null>;
  // Only the buttons on the Access screen use these. They also resolve to an error message or null.
  decide(id: string, approve: boolean): Promise<string | null>;
  removeCommand(name: string): Promise<string | null>;
  /** Shows the system's folder picker. */
  addFolder(): Promise<string | null>;
  setFolderWrite(path: string, write: boolean): Promise<string | null>;
  removeFolder(path: string): Promise<string | null>;
  onAccess(listener: (access: Access) => void): void;
  onPiece(listener: (piece: Piece) => void): void;
}
