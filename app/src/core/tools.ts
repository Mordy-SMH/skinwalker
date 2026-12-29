/** Something the brain may ask for. It has no other abilities. */
export interface Tool {
  name: string;
  description: string;
  /** JSON Schema for the arguments. */
  parameters: Record<string, unknown>;
  /** Whether it may be used when the character speaks up by itself. The rest need a message from the user first. */
  unasked?: boolean;
}

export interface ToolResult {
  ok: boolean;
  /** Told to the brain. */
  text: string;
}

/**
 * A set of tools and the code that carries them out: the memory, the command
 * whitelist, the folder list, the user's projects, the tasks for agents and the user's to-dos. Anything that reaches the PC must go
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
