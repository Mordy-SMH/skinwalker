/** Something the brain may ask for. This is all it ever gets to see of the PC. */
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
 * A set of tools and the code that carries them out. The command gate and the
 * memory are toolboxes. Sub-agents can become another one.
 */
export interface Toolbox {
  readonly tools: Tool[];
  call(name: string, args: Record<string, unknown>): Promise<ToolResult>;
}
