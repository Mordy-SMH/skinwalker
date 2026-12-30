/** Something the brain may ask for. It has no other abilities. */
export interface Tool {
  name: string;
  description: string;
  /** JSON Schema for the arguments. */
  parameters: Record<string, unknown>;
  /** What a call is about, in words for the user. Without it, the first text among the arguments is shown. */
  subject?(args: Record<string, unknown>): string;
  /** Whether it may be used when the character speaks up by itself. The rest need a message from the user first. */
  unasked?: boolean;
}

export interface ToolResult {
  ok: boolean;
  /** Told to the brain. */
  text: string;
  /** Shown to the brain, as data URLs. */
  images?: string[];
  /** Played to the brain, as a data URL. Only for a model that hears. */
  sound?: string;
}

/**
 * A set of tools and the code that carries them out: the memory, the command
 * whitelist, the folder list, the user's projects, the tasks for agents, the user's to-dos and the files in a chat. Anything that reaches the PC must go
 * through the whitelist or the folder list. Projects reach only the files in the app's own folder for them.
 */
export interface Toolbox {
  readonly tools: Tool[];
  /** Explains the tools to the brain when a conversation starts. */
  about?(): string;
  /** What happened since the last message that the brain should hear about. */
  news?(): string[];
  /** Whether that is worth speaking up about, without waiting for a message from the user. */
  pressing?(): boolean;
  call(name: string, args: Record<string, unknown>): Promise<ToolResult>;
}
