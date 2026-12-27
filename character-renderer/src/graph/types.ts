/** Socket types, as Blender names them. */
export type SocketType =
  | "VALUE"
  | "INT"
  | "BOOLEAN"
  | "VECTOR"
  | "RGBA"
  | "SHADER"
  | (string & {});

export interface Input {
  /** The types this value passes through, source first. Blender converts at each link. */
  chain: SocketType[];
  /** Set when unlinked. `null` means the node's own default, such as the surface normal. */
  value?: number | number[] | null;
  /** Set when linked. */
  node?: number;
  output?: number;
}

export interface GraphNode {
  type: string;
  props: Record<string, string | number | boolean>;
  inputs: (Input & { name: string })[];
  outputs: string[];
  value?: number | number[];
  texture?: number | null;
  /** Multiply the texture's color by its alpha. */
  premultiply?: boolean;
  ramp?: { interpolation: string; mode: string; stops: number[][] };
}

/** A material's node tree with its groups flattened. Nodes come before their users. */
export interface Graph {
  nodes: GraphNode[];
  surface: Input;
}
