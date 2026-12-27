/** Something the brain may ask for. It has no other abilities. */
export interface Tool {
  name: string;
  description: string;
  /** JSON Schema for the arguments. */
  parameters: Record<string, unknown>;
}

export interface ToolResult {
  ok: boolean;
  /** Told to the brain. */
  text: string;
}

/**
 * A set of tools and the code that carries them out: the memory, the command
 * whitelist and the folder list. Anything that reaches the PC must go through the last two.
 */
export interface Toolbox {
  readonly tools: Tool[];
  /** Explains the tools to the brain when a conversation starts. */
  about?(): string;
  /** What happened since the last message that the brain should hear about. */
  news?(): string[];
  call(name: string, args: Record<string, unknown>): Promise<ToolResult>;
}
