import type { Tool, ToolResult } from "./tools.ts";

export interface Message {
  from: "user" | "character";
  text: string;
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
  /** Send a message and stream the reply. Resolves when the reply is over. */
  reply(text: string, onText: (text: string) => void): Promise<void>;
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
}

/** An error whose message is written for the user. */
export class BrainError extends Error {}
