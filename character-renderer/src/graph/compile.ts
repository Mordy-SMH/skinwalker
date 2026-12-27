import { library } from "./library";
import type { Graph, GraphNode, Input, SocketType } from "./types";

type GlslType = "float" | "vec3" | "vec4";

/** One texture as one sampler: the same image can be sampled in different ways. */
export interface Sampler {
  uniform: string;
  texture: number;
  extension: string;
  interpolation: string;
}

export interface CompiledGraph {
  fragmentShader: string;
  samplers: Sampler[];
  /** Named directions the renderer must supply as `attr_n` uniforms. */
  attributes: { uniform: string; name: string }[];
  needs: { tangent: boolean; generated: boolean; uvs: number[] };
  /** Nodes with no GLSL version. They evaluate to black. */
  unsupported: string[];
}

export interface CompileOptions {
  lights: number;
  blend: "opaque" | "alpha" | "multiply";
  /** UV layer names in TEXCOORD order, and which one unnamed lookups use. */
  uvLayers: { names: string[]; active: number };
}

const glslType = (type: SocketType): GlslType =>
  type === "SHADER" ? "vec4" : type === "VECTOR" || type === "RGBA" ? "vec3" : "float";

const num = (v: number): string => {
  if (!Number.isFinite(v)) return "0.0";
  const text = String(v);
  return /[.e]/.test(text) ? text : `${text}.0`;
};
const vec3 = (v: number[]): string => `vec3(${v.slice(0, 3).map(num).join(", ")})`;

/** Blender's implicit conversion between two socket types. */
export function convert(expression: string, from: SocketType, to: SocketType): string {
  const a = glslType(from);
  const b = glslType(to);
  if (a === b) return expression;
  if (a === "float" && b === "vec3") return `vec3(${expression})`;
  if (a === "vec3" && b === "float")
    return from === "RGBA" ? `luma(${expression})` : `average(${expression})`;
  if (b === "vec4")
    return `vec4(${a === "float" ? `vec3(${expression})` : expression}, 1.0)`;
  return b === "vec3" ? `${expression}.rgb` : `luma(${expression}.rgb)`;
}

const MATH: Record<string, (a: string, b: string, c: string) => string> = {
  ADD: (a, b) => `${a} + ${b}`,
  SUBTRACT: (a, b) => `${a} - ${b}`,
  MULTIPLY: (a, b) => `${a} * ${b}`,
  DIVIDE: (a, b) => `safeDivide(${a}, ${b})`,
  MULTIPLY_ADD: (a, b, c) => `${a} * ${b} + ${c}`,
  POWER: (a, b) => `safePow(${a}, ${b})`,
  LOGARITHM: (a, b) => `(${a} > 0.0 && ${b} > 0.0 ? safeDivide(log(${a}), log(${b})) : 0.0)`,
  SQRT: (a) => `sqrt(max(${a}, 0.0))`,
  INVERSE_SQRT: (a) => `(${a} > 0.0 ? inversesqrt(${a}) : 0.0)`,
  ABSOLUTE: (a) => `abs(${a})`,
  EXPONENT: (a) => `exp(${a})`,
  MINIMUM: (a, b) => `min(${a}, ${b})`,
  MAXIMUM: (a, b) => `max(${a}, ${b})`,
  LESS_THAN: (a, b) => `float(${a} < ${b})`,
  GREATER_THAN: (a, b) => `float(${a} > ${b})`,
  SIGN: (a) => `sign(${a})`,
  COMPARE: (a, b, c) => `float(abs(${a} - ${b}) <= max(${c}, 1e-5))`,
  ROUND: (a) => `floor(${a} + 0.5)`,
  FLOOR: (a) => `floor(${a})`,
  CEIL: (a) => `ceil(${a})`,
  TRUNC: (a) => `trunc(${a})`,
  FRACT: (a) => `fract(${a})`,
  MODULO: (a, b) => `safeMod(${a}, ${b})`,
  FLOORED_MODULO: (a, b) => `(${b} != 0.0 ? mod(${a}, ${b}) : 0.0)`,
  WRAP: (a, b, c) => `wrapValue(${a}, ${b}, ${c})`,
  SNAP: (a, b) => `floor(safeDivide(${a}, ${b})) * ${b}`,
  PINGPONG: (a, b) => `pingPong(${a}, ${b})`,
  SINE: (a) => `sin(${a})`,
  COSINE: (a) => `cos(${a})`,
  TANGENT: (a) => `tan(${a})`,
  ARCSINE: (a) => `asin(clamp(${a}, -1.0, 1.0))`,
  ARCCOSINE: (a) => `acos(clamp(${a}, -1.0, 1.0))`,
  ARCTANGENT: (a) => `atan(${a})`,
  ARCTAN2: (a, b) => `atan(${a}, ${b})`,
  RADIANS: (a) => `radians(${a})`,
  DEGREES: (a) => `degrees(${a})`,
};

const VECTOR_MATH: Record<string, (a: string, b: string, c: string, scale: string) => string> = {
  ADD: (a, b) => `${a} + ${b}`,
  SUBTRACT: (a, b) => `${a} - ${b}`,
  MULTIPLY: (a, b) => `${a} * ${b}`,
  DIVIDE: (a, b) => `safeDivide(${a}, ${b})`,
  MULTIPLY_ADD: (a, b, c) => `${a} * ${b} + ${c}`,
  CROSS_PRODUCT: (a, b) => `cross(${a}, ${b})`,
  PROJECT: (a, b) => `${b} * safeDivide(dot(${a}, ${b}), dot(${b}, ${b}))`,
  REFLECT: (a, b) => `reflect(${a}, safeNormalize(${b}))`,
  SCALE: (a, _b, _c, s) => `${a} * ${s}`,
  NORMALIZE: (a) => `safeNormalize(${a})`,
  ABSOLUTE: (a) => `abs(${a})`,
  MINIMUM: (a, b) => `min(${a}, ${b})`,
  MAXIMUM: (a, b) => `max(${a}, ${b})`,
  FLOOR: (a) => `floor(${a})`,
  CEIL: (a) => `ceil(${a})`,
  FRACTION: (a) => `fract(${a})`,
  SINE: (a) => `sin(${a})`,
  COSINE: (a) => `cos(${a})`,
  TANGENT: (a) => `tan(${a})`,
};

/** Vector math that returns a number. */
const VECTOR_MEASURE: Record<string, (a: string, b: string) => string> = {
  DOT_PRODUCT: (a, b) => `dot(${a}, ${b})`,
  DISTANCE: (a, b) => `distance(${a}, ${b})`,
  LENGTH: (a) => `length(${a})`,
};

const BLEND: Record<string, (t: string, a: string, b: string) => string> = {
  MIX: (t, a, b) => `mix(${a}, ${b}, ${t})`,
  MULTIPLY: (t, a, b) => `mix(${a}, ${a} * ${b}, ${t})`,
  ADD: (t, a, b) => `${a} + ${b} * ${t}`,
  SUBTRACT: (t, a, b) => `${a} - ${b} * ${t}`,
  DIVIDE: (t, a, b) => `mix(${a}, safeDivide(${a}, ${b}), ${t})`,
  DIFFERENCE: (t, a, b) => `mix(${a}, abs(${a} - ${b}), ${t})`,
  EXCLUSION: (t, a, b) => `max(mix(${a}, ${a} + ${b} - 2.0 * ${a} * ${b}, ${t}), 0.0)`,
  DARKEN: (t, a, b) => `mix(${a}, min(${a}, ${b}), ${t})`,
  LIGHTEN: (t, a, b) => `mix(${a}, max(${a}, ${b}), ${t})`,
  SCREEN: (t, a, b) => `1.0 - (vec3(1.0 - ${t}) + ${t} * (1.0 - ${b})) * (1.0 - ${a})`,
  OVERLAY: (t, a, b) => `mixOverlay(${t}, ${a}, ${b})`,
  SOFT_LIGHT: (t, a, b) => `mixSoftLight(${t}, ${a}, ${b})`,
  LINEAR_LIGHT: (t, a, b) => `${a} + ${t} * (2.0 * ${b} - 1.0)`,
  HUE: (t, a, b) => `mixHsv(${t}, ${a}, ${b}, bvec3(true, false, false))`,
  SATURATION: (t, a, b) => `mixHsv(${t}, ${a}, ${b}, bvec3(false, true, false))`,
  VALUE: (t, a, b) => `mixHsv(${t}, ${a}, ${b}, bvec3(false, false, true))`,
  COLOR: (t, a, b) => `mixHsv(${t}, ${a}, ${b}, bvec3(true, true, false))`,
};

class Compiler {
  readonly functions: string[] = [];
  readonly body: string[] = [];
  readonly samplers: Sampler[] = [];
  readonly attributes: { uniform: string; name: string }[] = [];
  readonly unsupported = new Set<string>();
  readonly uvs = new Set<number>();
  tangent = false;
  generated = false;

  constructor(
    private readonly graph: Graph,
    private readonly options: CompileOptions,
  ) {}

  run(): string {
    this.graph.nodes.forEach((node, index) => this.node(node, index));
    return this.read(this.graph.surface);
  }

  private read(input: Input | undefined, fallback?: string): string {
    if (!input) return fallback ?? "0.0";
    const { chain } = input;
    let expression: string;
    if (input.node !== undefined) {
      expression = `n${input.node}_${input.output}`;
    } else if (input.value === null || input.value === undefined) {
      if (fallback !== undefined) return fallback;
      expression = { float: "0.0", vec3: "vec3(0.0)", vec4: "vec4(0.0)" }[glslType(chain[0]!)];
    } else {
      expression = Array.isArray(input.value) ? vec3(input.value) : num(input.value);
      if (expression.startsWith("-")) expression = `(${expression})`;
    }
    for (let i = 1; i < chain.length; i++)
      expression = convert(expression, chain[i - 1]!, chain[i]!);
    return expression;
  }

  private sampler(node: GraphNode): string {
    const extension = String(node.props.extension ?? "REPEAT");
    const interpolation = String(node.props.interpolation ?? "Linear");
    const texture = node.texture!;
    let entry = this.samplers.find(
      (s) =>
        s.texture === texture && s.extension === extension && s.interpolation === interpolation,
    );
    if (!entry) {
      entry = { uniform: `tex_${this.samplers.length}`, texture, extension, interpolation };
      this.samplers.push(entry);
    }
    return entry.uniform;
  }

  private uv(name?: unknown): string {
    const { names, active } = this.options.uvLayers;
    if (names.length === 0) return "vec3(0.0)";
    const found = name ? names.indexOf(String(name)) : active;
    const index = found < 0 ? active : found;
    this.uvs.add(index);
    return `vec3(vUv${index}, 0.0)`;
  }

  private ramp(node: GraphNode, index: number, factor: string): string {
    const { interpolation, stops } = node.ramp!;
    const lines = [`vec4 result = vec4(${stops[0]!.slice(1).map(num).join(", ")});`];
    for (let i = 1; i < stops.length; i++) {
      const [start, end] = [stops[i - 1]![0]!, stops[i]![0]!];
      const color = `vec4(${stops[i]!.slice(1).map(num).join(", ")})`;
      if (interpolation === "CONSTANT" || end <= start) {
        lines.push(`if (t >= ${num(end)}) result = ${color};`);
      } else {
        const step = `clamp((t - ${num(start)}) / ${num(end - start)}, 0.0, 1.0)`;
        const eased = interpolation === "EASE" ? `smoothstep(0.0, 1.0, ${step})` : step;
        lines.push(`result = mix(result, ${color}, ${eased});`);
      }
    }
    this.functions.push(`vec4 ramp${index}(float t) {\n  ${lines.join("\n  ")}\n  return result;\n}`);
    return `ramp${index}(${factor})`;
  }

  private node(node: GraphNode, index: number): void {
    const { props } = node;
    const named = (name: string) => node.inputs.find((i) => i.name === name);
    const at = (i: number, fallback?: string) => this.read(node.inputs[i], fallback);
    const by = (name: string, fallback?: string) => this.read(named(name), fallback);
    /** Declare one variable for each output, by position. */
    const out = (type: GlslType, ...values: string[]) =>
      values.forEach((value, i) => this.body.push(`${type} n${index}_${i} = ${value};`));
    /** Declare outputs by name, for nodes whose outputs can be hidden or reordered. */
    const outputs = (table: Record<string, [GlslType, string]>) =>
      node.outputs.forEach((name, i) => {
        const [type, value] = table[name] ?? ["float", "0.0"];
        this.body.push(`${type} n${index}_${i} = ${value};`);
      });
    const saturate = (value: string, on: unknown) => (on ? `clamp(${value}, 0.0, 1.0)` : value);
    const normal = (name = "Normal") => {
      const input = named(name);
      return input?.node !== undefined ? `normalize(${this.read(input)})` : "N";
    };

    switch (node.type) {
      case "RGB":
        return out("vec3", vec3(node.value as number[]));
      case "VALUE":
        return out("float", num(node.value as number));

      case "TEX_COORD": {
        const generated = node.outputs.includes("Generated") && this.isUsed(index, "Generated");
        this.generated ||= generated;
        return outputs({
          Generated: ["vec3", generated ? "vGenerated" : "vec3(0.0)"],
          Normal: ["vec3", "N"],
          UV: ["vec3", this.isUsed(index, "UV") ? this.uv() : "vec3(0.0)"],
          Object: ["vec3", "P"],
          Camera: ["vec3", "toCamera(P - cameraPositionZ)"],
          Window: ["vec3", "vec3(gl_FragCoord.xy / resolution, 0.0)"],
          Reflection: ["vec3", "reflect(-V, N)"],
        });
      }
      case "UVMAP":
        return out("vec3", this.uv(props.uv_map));
      case "NEW_GEOMETRY":
        return outputs({
          Position: ["vec3", "P"],
          Normal: ["vec3", "N"],
          Tangent: ["vec3", "vec3(1.0, 0.0, 0.0)"],
          "True Normal": ["vec3", "normalize(cross(dFdx(P), dFdy(P)))"],
          Incoming: ["vec3", "V"],
          Parametric: ["vec3", "vec3(0.0)"],
          Backfacing: ["float", "float(!gl_FrontFacing)"],
        });
      case "ATTRIBUTE": {
        const name = String(props.attribute_name);
        let entry = this.attributes.find((a) => a.name === name);
        if (!entry) {
          entry = { uniform: `attr_${this.attributes.length}`, name };
          this.attributes.push(entry);
        }
        return outputs({
          Color: ["vec3", entry.uniform],
          Vector: ["vec3", entry.uniform],
          Factor: ["float", `average(${entry.uniform})`],
          Alpha: ["float", "1.0"],
        });
      }

      case "TEX_IMAGE": {
        if (node.texture === null || node.texture === undefined)
          return outputs({ Color: ["vec3", "vec3(0.0)"], Alpha: ["float", "1.0"] });
        const vector = named("Vector");
        const uv = vector?.node !== undefined ? this.read(vector) : this.uv();
        this.body.push(`vec4 n${index} = texture2D(${this.sampler(node)}, ${uv}.xy);`);
        const color = node.premultiply ? `n${index}.rgb * n${index}.a` : `n${index}.rgb`;
        return outputs({ Color: ["vec3", color], Alpha: ["float", `n${index}.a`] });
      }

      case "NORMAL_MAP": {
        if (props.space !== "TANGENT") this.unsupported.add(`NORMAL_MAP (${props.space})`);
        this.tangent = true;
        return out("vec3", `perturbNormal(${by("Color")}, ${by("Strength", "1.0")})`);
      }

      case "MAPPING": {
        const v = `${by("Vector")}`;
        const rotation = `eulerMatrix(${by("Rotation", "vec3(0.0)")})`;
        const location = by("Location", "vec3(0.0)");
        const scale = by("Scale", "vec3(1.0)");
        switch (props.vector_type) {
          case "TEXTURE":
            return out("vec3", `safeDivide((${v} - ${location}) * ${rotation}, ${scale})`);
          case "VECTOR":
            return out("vec3", `${rotation} * (${v} * ${scale})`);
          case "NORMAL":
            return out("vec3", `safeNormalize(${rotation} * safeDivide(${v}, ${scale}))`);
          default:
            return out("vec3", `${rotation} * (${v} * ${scale}) + ${location}`);
        }
      }
      case "VECT_TRANSFORM": {
        const { convert_from: from, convert_to: to, vector_type: kind } = props;
        const v = at(0);
        const point = kind === "POINT";
        // The character's own space and the world are treated as the same thing.
        let value = v;
        if (from !== "CAMERA" && to === "CAMERA")
          value = `toCamera(${v}${point ? " - cameraPositionZ" : ""})`;
        if (from === "CAMERA" && to !== "CAMERA")
          value = `fromCamera(${v})${point ? " + cameraPositionZ" : ""}`;
        return out("vec3", kind === "NORMAL" ? `safeNormalize(${value})` : value);
      }

      case "MATH": {
        const operation = MATH[String(props.operation)];
        if (!operation) break;
        return out("float", saturate(operation(at(0), at(1), at(2)), props.use_clamp));
      }
      case "VECT_MATH": {
        const name = String(props.operation);
        if (VECTOR_MEASURE[name]) return out("float", VECTOR_MEASURE[name](at(0), at(1)));
        const operation = VECTOR_MATH[name];
        if (!operation) break;
        return out("vec3", operation(at(0), at(1), at(2), by("Scale")));
      }
      case "COMBXYZ":
        return out("vec3", `vec3(${at(0)}, ${at(1)}, ${at(2)})`);
      case "SEPXYZ":
        return out("float", ...["x", "y", "z"].map((c) => `${at(0)}.${c}`));
      case "COMBINE_COLOR": {
        const color = `vec3(${at(0)}, ${at(1)}, ${at(2)})`;
        if (props.mode === "HSL") this.unsupported.add("COMBINE_COLOR (HSL)");
        return out("vec3", props.mode === "HSV" ? `hsvToRgb(${color})` : color);
      }
      case "SEPARATE_COLOR": {
        if (props.mode === "HSL") this.unsupported.add("SEPARATE_COLOR (HSL)");
        const color = props.mode === "HSV" ? `rgbToHsv(${at(0)})` : at(0);
        this.body.push(`vec3 n${index} = ${color};`);
        return out("float", `n${index}.x`, `n${index}.y`, `n${index}.z`);
      }
      case "CLAMP":
        return out("float", `clamp(${at(0)}, ${at(1)}, ${at(2)})`);
      case "MAP_RANGE": {
        if (props.data_type === "FLOAT_VECTOR") break;
        const [value, fromMin, fromMax, toMin, toMax] = [0, 1, 2, 3, 4].map((i) => at(i));
        let t = `safeDivide(${value} - ${fromMin}, ${fromMax} - ${fromMin})`;
        if (props.interpolation_type === "SMOOTHSTEP") t = `smoothstep(0.0, 1.0, ${t})`;
        else if (props.interpolation_type !== "LINEAR") break;
        return out("float", `mix(${toMin}, ${toMax}, ${saturate(t, props.clamp)})`);
      }

      case "VALTORGB": {
        const { interpolation, mode } = node.ramp!;
        if (!["LINEAR", "CONSTANT", "EASE"].includes(interpolation) || mode !== "RGB")
          this.unsupported.add(`VALTORGB (${mode} ${interpolation}, drawn as linear)`);
        this.body.push(`vec4 n${index} = ${this.ramp(node, index, at(0))};`);
        return outputs({ Color: ["vec3", `n${index}.rgb`], Alpha: ["float", `n${index}.a`] });
      }
      case "MIX": {
        if (props.data_type === "ROTATION") break;
        const factor = saturate(at(0), props.clamp_factor);
        const type: GlslType = props.data_type === "FLOAT" ? "float" : "vec3";
        const blend = props.data_type === "RGBA" ? String(props.blend_type) : "MIX";
        const operation = BLEND[blend];
        if (!operation) this.unsupported.add(`MIX (${blend}, drawn as a plain mix)`);
        const value = (operation ?? BLEND.MIX!)(factor, at(1), at(2));
        return out(type, saturate(value, props.clamp_result));
      }
      case "INVERT":
        return out("vec3", `mix(${by("Color")}, 1.0 - ${by("Color")}, ${by("Factor")})`);
      case "HUE_SAT":
        return out(
          "vec3",
          `hueSaturation(${["Hue", "Saturation", "Value", "Factor", "Color"].map((n) => by(n)).join(", ")})`,
        );
      case "BRIGHTCONTRAST": {
        const contrast = by("Contrast");
        const offset = `${by("Brightness", by("Bright"))} - ${contrast} * 0.5`;
        return out("vec3", `max((1.0 + ${contrast}) * ${by("Color")} + (${offset}), 0.0)`);
      }
      case "GAMMA":
        return out("vec3", `pow(max(${by("Color")}, 0.0), vec3(${by("Gamma")}))`);
      case "RGBTOBW":
        return out("float", at(0).startsWith("luma") ? at(0) : `luma(${at(0)})`);

      case "FRESNEL": {
        const ior = `max(${by("IOR")}, 1e-5)`;
        return out(
          "float",
          `fresnelDielectric(V, ${normal()}, gl_FrontFacing ? ${ior} : 1.0 / ${ior})`,
        );
      }
      case "LAYER_WEIGHT": {
        const blend = `clamp(${by("Blend")}, 0.0, 0.99999)`;
        const eta = `max(1.0 - ${blend}, 1e-5)`;
        return outputs({
          Fresnel: [
            "float",
            `fresnelDielectric(V, ${normal()}, gl_FrontFacing ? 1.0 / ${eta} : ${eta})`,
          ],
          Facing: [
            "float",
            `1.0 - pow(abs(dot(V, ${normal()})), ${blend} < 0.5 ? 2.0 * ${blend} : 0.5 / (1.0 - ${blend}))`,
          ],
        });
      }

      case "EMISSION":
        return out("vec4", `vec4(${by("Color")} * ${by("Strength")}, 1.0)`);
      case "BSDF_DIFFUSE":
        return out("vec4", `vec4(${by("Color")} * diffuseLight(${normal()}), 1.0)`);
      case "BSDF_GLOSSY":
      case "BSDF_ANISOTROPIC":
        return out(
          "vec4",
          `vec4(specularLight(${normal()}, V, ${by("Color")}, ${by("Roughness")}), 1.0)`,
        );
      case "EEVEE_SPECULAR": {
        const n = normal();
        const light = [
          `${by("Base Color")} * diffuseLight(${n})`,
          `specularLight(${n}, V, ${by("Specular")}, ${by("Roughness")})`,
          by("Emissive Color"),
        ].join(" + ");
        const opacity = `(1.0 - ${by("Transparency")})`;
        return out("vec4", `vec4((${light}) * ${opacity}, ${opacity})`);
      }
      case "BSDF_PRINCIPLED": {
        const surface = `principled(${by("Base Color")}, ${by("Metallic")}, ${by("Roughness")}, ${by("IOR", "1.5")}, ${normal()}, V)`;
        const glow = `${by("Emission Color", "vec3(0.0)")} * ${by("Emission Strength", "0.0")}`;
        const opacity = by("Alpha", "1.0");
        return out("vec4", `vec4((${surface} + ${glow}) * ${opacity}, ${opacity})`);
      }
      case "BSDF_TRANSPARENT":
        // Alone it tints what is behind it. See the multiply blend in `compileGraph`.
        return out(
          "vec4",
          this.options.blend === "multiply"
            ? `vec4(${by("Color")}, 1.0)`
            : `vec4(vec3(0.0), 1.0 - luma(${by("Color")}))`,
        );
      case "MIX_SHADER":
        return out("vec4", `mix(${at(1)}, ${at(2)}, clamp(${at(0)}, 0.0, 1.0))`);
      case "ADD_SHADER":
        return out("vec4", `vec4(${at(0)}.rgb + ${at(1)}.rgb, min(${at(0)}.a + ${at(1)}.a, 1.0))`);
      case "SHADERTORGB":
        return outputs({ Color: ["vec3", `${at(0)}.rgb`], Alpha: ["float", `${at(0)}.a`] });
    }

    // Unknown node: keep the shader valid so the rest of the character still draws.
    this.unsupported.add(
      props.operation ? `${node.type} (${props.operation})` : node.type,
    );
    node.outputs.forEach((_, i) => {
      const type = glslType(this.outputType(index, i));
      this.body.push(`${type} n${index}_${i} = ${type}(0.0);`);
    });
  }

  private *readsOf(index: number): Generator<Input> {
    for (const node of this.graph.nodes)
      for (const input of node.inputs) if (input.node === index) yield input;
    if (this.graph.surface.node === index) yield this.graph.surface;
  }

  private isUsed(index: number, output: string): boolean {
    const position = this.graph.nodes[index]!.outputs.indexOf(output);
    return [...this.readsOf(index)].some((input) => input.output === position);
  }

  private outputType(index: number, output: number): SocketType {
    for (const input of this.readsOf(index)) if (input.output === output) return input.chain[0]!;
    return "VALUE";
  }
}

/** Turn a Blender material's node graph into a fragment shader. */
export function compileGraph(graph: Graph, options: CompileOptions): CompiledGraph {
  const compiler = new Compiler(graph, options);
  const surface = compiler.run();
  const uvs = [...compiler.uvs].sort();

  const fragmentShader = /* glsl */ `
#define NUM_LIGHTS ${Math.max(options.lights, 1)}
uniform vec3 lightDirection[NUM_LIGHTS];
uniform vec3 lightColor[NUM_LIGHTS];
uniform vec3 ambientColor;
uniform vec2 resolution;
uniform sampler2D ltcTable;
uniform sampler2D ltcTotals;
${compiler.samplers.map((s) => `uniform sampler2D ${s.uniform};`).join("\n")}
${compiler.attributes.map((a) => `uniform vec3 ${a.uniform};`).join("\n")}

varying vec3 vPosition;
varying vec3 vNormalZ;
${uvs.map((i) => `varying vec2 vUv${i};`).join("\n")}
${compiler.tangent ? "varying vec4 vTangent;" : ""}
${compiler.generated ? "varying vec3 vGenerated;" : ""}

${library}

// Blender is Z up, three.js is Y up. Blender's shader camera looks along +Z.
vec3 toZUp(vec3 v) { return vec3(v.x, -v.z, v.y); }
vec3 toCamera(vec3 v) {
  vec3 c = mat3(viewMatrix) * vec3(v.x, v.z, -v.y);
  return vec3(c.xy, -c.z);
}
vec3 fromCamera(vec3 v) { return toZUp(vec3(v.xy, -v.z) * mat3(viewMatrix)); }

vec3 N;

${
  compiler.tangent
    ? `vec3 perturbNormal(vec3 color, float strength) {
  float facing = gl_FrontFacing ? 1.0 : -1.0;
  vec3 n = vNormalZ;
  vec3 b = vTangent.w * cross(n, vTangent.xyz);
  vec3 t = color * 2.0 - 1.0;
  vec3 mapped = safeNormalize(t.x * vTangent.xyz + t.y * b + t.z * n) * facing;
  return safeNormalize(mix(N, mapped, max(strength, 0.0)));
}`
    : ""
}

${compiler.functions.join("\n")}

void main() {
  vec3 cameraPositionZ = toZUp(cameraPosition);
  vec3 P = vPosition;
  vec3 V = normalize(cameraPositionZ - P);
  N = normalize(vNormalZ) * (gl_FrontFacing ? 1.0 : -1.0);
  ${compiler.body.join("\n  ")}
  gl_FragColor = ${surface};
  ${options.blend === "alpha" ? "gl_FragColor.rgb /= max(gl_FragColor.a, 1e-5);" : "gl_FragColor.a = 1.0;"}
  #include <colorspace_fragment>
}
`;

  return {
    fragmentShader,
    samplers: compiler.samplers,
    attributes: compiler.attributes,
    needs: { tangent: compiler.tangent, generated: compiler.generated, uvs },
    unsupported: [...compiler.unsupported],
  };
}
