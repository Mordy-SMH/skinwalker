import type { Message } from "./core/brain.ts";
import type { Piece } from "./core/moods.ts";

export interface State {
  /** Null when no character could be loaded. */
  character: { name: string; url: string } | null;
  /** Anything the user has to fix, in words. */
  problems: string[];
  signedIn: boolean;
  history: Message[];
}

/** Everything the page can do. Preload puts it on `window.skinwalker`. */
export interface Bridge {
  state(): Promise<State>;
  /** These two resolve to an error message, or null if all went well. */
  signIn(): Promise<string | null>;
  say(text: string): Promise<string | null>;
  stop(): Promise<void>;
  onPiece(listener: (piece: Piece) => void): void;
}
