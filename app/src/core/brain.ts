import type { ChatFile } from "./recognize.ts";
import type { Thinking } from "./thinking.ts";
import type { Tool, ToolResult } from "./tools.ts";

export interface Message {
  from: "user" | "character";
  text: string;
  /** Pictures sent along. What the strings are depends on who holds the message: an address from Chats, or a file for a brain. */
  pictures?: string[];
  /** Other files sent along. A brain gets a note in the text instead. */
  files?: ChatFile[];
  /** What went on before the character said it. Only for the user: the brain never gets it back. */
  thinking?: Thinking;
}

export interface Session {
  instructions: string;
  tools: Tool[];
  /** Earlier messages to pick up from. */
  history: Message[];
  callTool(name: string, args: Record<string, unknown>): Promise<ToolResult>;
}

/** A language model. It can only return text and ask for the session's tools. */
export interface Brain {
  /** Start a conversation, dropping the current one. */
  begin(session: Session): Promise<void>;
  /**
   * Send a message, with the files of any pictures, and stream the reply. Resolves when the reply is over.
   * With `onThought`, a summary of the thinking is asked for and streamed too, in Markdown.
   */
  reply(text: string, onText: (text: string) => void, onThought?: (text: string) => void, pictures?: string[]): Promise<void>;
  /** Cut the current reply short. */
  stop(): Promise<void>;
}

/** A model the user can pick, and how hard it may think. */
export interface Model {
  id: string;
  name: string;
  efforts: string[];
  defaultEffort: string;
  /** What the user's plan picks by itself. */
  isDefault: boolean;
  /** Whether it takes sound. */
  hears: boolean;
}

/** One of the plan's usage limits, as the provider reports it. */
export interface Limit {
  /** Set when the limit is for something other than the plan as a whole. */
  name?: string;
  /** How long the limit's window is. */
  minutes?: number;
  /** Percent. */
  used: number;
  /** Milliseconds since 1970. */
  resetsAt?: number;
}

/** An error whose message is written for the user. */
export class BrainError extends Error {}
