import { describe, expect, it } from "vitest";
import { compileGraph, convert, type CompileOptions } from "../src/graph/compile";
import type { Graph, GraphNode } from "../src/graph/types";

const options: CompileOptions = {
  lights: 1,
  blend: "opaque",
  uvLayers: { names: ["A", "B"], active: 0 },
};
const node = (type: string, rest: Partial<GraphNode> = {}): GraphNode => ({
  type,
  props: {},
  inputs: [],
  outputs: ["Color"],
  ...rest,
});
const graph = (...nodes: GraphNode[]): Graph => ({
  nodes,
  surface: { chain: ["RGBA", "SHADER"], node: nodes.length - 1, output: 0 },
});

describe("convert", () => {
  it("follows Blender's rules for turning colors and vectors into numbers", () => {
    expect(convert("c", "RGBA", "VALUE")).toBe("luma(c)");
    expect(convert("v", "VECTOR", "VALUE")).toBe("average(v)");
    expect(convert("f", "VALUE", "RGBA")).toBe("vec3(f)");
    expect(convert("c", "RGBA", "VECTOR")).toBe("c");
  });
});

describe("compileGraph", () => {
  it("applies every conversion along a chain", () => {
    const { fragmentShader } = compileGraph(
      {
        nodes: [node("RGB", { value: [1, 0, 0, 1] })],
        surface: { chain: ["RGBA", "VALUE", "RGBA", "SHADER"], node: 0, output: 0 },
      },
      options,
    );
    expect(fragmentShader).toContain("gl_FragColor = vec4(vec3(luma(n0_0)), 1.0);");
  });

  it("shares a sampler between nodes that sample an image the same way", () => {
    const image = (interpolation: string) =>
      node("TEX_IMAGE", {
        texture: 3,
        props: { extension: "REPEAT", interpolation },
        inputs: [{ name: "Vector", chain: ["VECTOR"], value: null }],
        outputs: ["Color", "Alpha"],
      });
    const { samplers, needs } = compileGraph(
      graph(image("Linear"), image("Linear"), image("Closest")),
      options,
    );
    expect(samplers.map((s) => s.interpolation)).toEqual(["Linear", "Closest"]);
    expect(needs.uvs).toEqual([0]);
  });

  it("looks UV layers up by name", () => {
    const { needs } = compileGraph(graph(node("UVMAP", { props: { uv_map: "B" } })), options);
    expect(needs.uvs).toEqual([1]);
  });

  it("uses the surface normal when a normal input is not linked", () => {
    const { fragmentShader } = compileGraph(
      graph(
        node("BSDF_DIFFUSE", {
          inputs: [
            { name: "Color", chain: ["RGBA"], value: [1, 1, 1, 1] },
            { name: "Normal", chain: ["VECTOR"], value: null },
          ],
        }),
      ),
      options,
    );
    expect(fragmentShader).toContain("diffuseLight(N)");
  });

  it("asks for each named attribute once", () => {
    const sun = node("ATTRIBUTE", { props: { attribute_name: "SUN" }, outputs: ["Vector"] });
    expect(compileGraph(graph(sun, sun), options).attributes).toEqual([
      { uniform: "attr_0", name: "SUN" },
    ]);
  });

  it("reports nodes it can't draw and still returns a complete shader", () => {
    const { unsupported, fragmentShader } = compileGraph(graph(node("TEX_VORONOI")), options);
    expect(unsupported).toEqual(["TEX_VORONOI"]);
    expect(fragmentShader).toContain("vec3 n0_0 = vec3(0.0);");
  });
});
