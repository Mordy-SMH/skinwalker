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
 * A set of tools and the code that carries them out. The memory is the only one.
 * Never add one that reaches the PC unless the user asked for that exact ability.
 */
export interface Toolbox {
  readonly tools: Tool[];
  call(name: string, args: Record<string, unknown>): Promise<ToolResult>;
}
