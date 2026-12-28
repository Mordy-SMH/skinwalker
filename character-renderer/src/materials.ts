import * as THREE from "three";
import { RectAreaLightTexturesLib } from "three/addons/lights/RectAreaLightTexturesLib.js";
import { compileGraph, type CompiledGraph } from "./graph/compile";
import type { Look } from "./look";
import type { ShaderPack } from "./pack";

/** Convert a direction from Blender's Z-up axes to three.js. */
export const fromZUp = ([x = 0, y = 0, z = 0]: number[]): THREE.Vector3 =>
  new THREE.Vector3(x, z, -y);

const toZUp = (v: THREE.Vector3, target: THREE.Vector3): THREE.Vector3 =>
  target.set(v.x, -v.z, v.y);

const WRAP: Record<string, THREE.Wrapping> = {
  REPEAT: THREE.RepeatWrapping,
  MIRROR: THREE.MirroredRepeatWrapping,
  EXTEND: THREE.ClampToEdgeWrapping,
  CLIP: THREE.ClampToEdgeWrapping,
};

function vertexShader({ needs }: CompiledGraph): string {
  return /* glsl */ `
#include <common>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>

varying vec3 vPosition;
varying vec3 vNormalZ;
${needs.uvs.map((i) => `${i ? `attribute vec2 uv${i};` : ""} varying vec2 vUv${i};`).join("\n")}
${needs.tangent ? "attribute vec4 tangent; varying vec4 vTangent;" : ""}
${needs.generated ? "attribute vec3 _generated; varying vec3 vGenerated;" : ""}

vec3 zUp(vec3 v) { return vec3(v.x, -v.z, v.y); }

void main() {
  #include <beginnormal_vertex>
  #include <morphnormal_vertex>
  #include <skinbase_vertex>
  mat3 turn = mat3(1.0);
  #ifdef USE_SKINNING
    turn = mat3(bindMatrixInverse) * mat3(
      skinWeight.x * boneMatX + skinWeight.y * boneMatY +
      skinWeight.z * boneMatZ + skinWeight.w * boneMatW
    ) * mat3(bindMatrix);
  #endif
  #include <begin_vertex>
  #include <morphtarget_vertex>
  #include <skinning_vertex>

  mat3 world = mat3(modelMatrix) * turn;
  vNormalZ = zUp(normalize(world * objectNormal));
  ${needs.tangent ? "vTangent = vec4(zUp(normalize(world * tangent.xyz)), tangent.w);" : ""}
  ${needs.generated ? "vGenerated = _generated;" : ""}
  ${needs.uvs.map((i) => `vUv${i} = vec2(uv${i || ""}.x, 1.0 - uv${i || ""}.y);`).join("\n  ")}

  vec4 worldPosition = modelMatrix * vec4(transformed, 1.0);
  vPosition = zUp(worldPosition.xyz);
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;
}

interface BoneDirection {
  bone: THREE.Object3D | null;
  local: THREE.Vector3;
  uniform: { value: THREE.Vector3 };
}

/** Builds a character's materials and keeps their shared inputs up to date. */
export class CharacterMaterials implements Look {
  readonly unsupported: string[] = [];
  /** These shaders are told about the light directly. */
  readonly lights: THREE.Object3D[] = [];
  private readonly shared: {
    lightDirection: { value: THREE.Vector3[] };
    lightColor: { value: THREE.Vector3[] };
    ambientColor: { value: THREE.Vector3 };
    resolution: { value: THREE.Vector2 };
    ltcTable: { value: THREE.Texture };
    ltcTotals: { value: THREE.Texture };
  };
  private readonly cache = new Map<string, THREE.ShaderMaterial>();
  private readonly samplers = new Map<string, THREE.Texture>();
  private readonly attributes = new Map<string, { value: THREE.Vector3 }>();
  private readonly boneDirections: BoneDirection[] = [];
  private readonly lightRest: THREE.Vector3[];
  private readonly rotation = new THREE.Quaternion();
  private readonly scratch = new THREE.Vector3();

  constructor(
    private readonly pack: ShaderPack,
    private readonly anisotropy: number,
  ) {
    const { manifest } = pack;
    const lights = manifest.lights.length ? manifest.lights : [{ direction: [0, 0, 1], color: [0, 0, 0] }];
    const tables = RectAreaLightTexturesLib.init();
    this.lightRest = lights.map((light) => fromZUp(light.direction));
    this.shared = {
      lightDirection: { value: lights.map((l) => new THREE.Vector3(...l.direction)) },
      lightColor: { value: lights.map((l) => new THREE.Vector3(...l.color)) },
      ambientColor: { value: new THREE.Vector3(...manifest.ambient) },
      resolution: { value: new THREE.Vector2(1, 1) },
      ltcTable: { value: tables.LTC_FLOAT_1 },
      ltcTotals: { value: tables.LTC_FLOAT_2 },
    };

    pack.scene.updateMatrixWorld(true);
    for (const [name, binding] of Object.entries(manifest.attributes)) {
      if (binding.kind === "light") {
        const value = this.shared.lightDirection.value[binding.light];
        if (value) this.attributes.set(name, { value });
        continue;
      }
      // The pack is exported in its default pose, so the direction can be tied to the bone now.
      const uniform = { value: new THREE.Vector3(...binding.direction) };
      const bone = (binding.bone && pack.nodes.get(binding.bone)) || null;
      const local = fromZUp(binding.direction);
      if (bone) local.applyQuaternion(bone.getWorldQuaternion(new THREE.Quaternion()).invert());
      this.attributes.set(name, uniform);
      this.boneDirections.push({ bone, local, uniform });
    }

    for (const { mesh, object, material } of pack.parts) {
      const built = this.build(material, object);
      if (!built) continue;
      mesh.material = built;
      if (built.blending === THREE.CustomBlending) mesh.renderOrder = 1;
    }
  }

  setLight({ yaw = 0, pitch = 0, strength = 1 }): void {
    this.rotation.setFromEuler(
      new THREE.Euler(THREE.MathUtils.degToRad(pitch), THREE.MathUtils.degToRad(yaw), 0, "YXZ"),
    );
    this.lightRest.forEach((rest, i) => {
      toZUp(this.scratch.copy(rest).applyQuaternion(this.rotation), this.shared.lightDirection.value[i]!);
      const color = this.pack.manifest.lights[i]?.color ?? [0, 0, 0];
      this.shared.lightColor.value[i]!.fromArray(color).multiplyScalar(strength);
    });
  }

  setResolution(width: number, height: number): void {
    this.shared.resolution.value.set(width, height);
  }

  setOutlines(visible: boolean): void {
    for (const material of this.cache.values())
      if (this.pack.manifest.outlines.includes(material.name)) material.visible = visible;
  }

  update(): void {
    const turn = new THREE.Quaternion();
    for (const { bone, local, uniform } of this.boneDirections) {
      if (!bone) continue;
      this.scratch.copy(local).applyQuaternion(bone.getWorldQuaternion(turn));
      toZUp(this.scratch, uniform.value);
    }
  }

  dispose(): void {
    for (const material of this.cache.values()) material.dispose();
    for (const texture of [...this.samplers.values(), ...this.pack.textures]) texture.dispose();
    for (const { mesh } of this.pack.parts) mesh.geometry.dispose();
  }

  private sampler(index: number, extension: string, interpolation: string): THREE.Texture {
    const key = `${index} ${extension} ${interpolation}`;
    let texture = this.samplers.get(key);
    if (!texture) {
      // Clones share the image, so it is only uploaded once.
      texture = this.pack.textures[index]!.clone();
      texture.wrapS = texture.wrapT = WRAP[extension] ?? THREE.RepeatWrapping;
      texture.anisotropy = this.anisotropy;
      if (interpolation === "Closest") {
        texture.magFilter = THREE.NearestFilter;
        texture.minFilter = THREE.NearestFilter;
        texture.generateMipmaps = false;
      }
      this.samplers.set(key, texture);
    }
    return texture;
  }

  private build(name: string, object: string): THREE.ShaderMaterial | null {
    const source = this.pack.manifest.materials[name];
    if (!source) return null;
    const uvLayers = this.pack.manifest.uvLayers[object] ?? { names: [], active: 0 };
    const key = [name, uvLayers.active, uvLayers.names.join()].join("|");
    const existing = this.cache.get(key);
    if (existing) return existing;

    const compiled = compileGraph(source.graph, {
      lights: this.shared.lightDirection.value.length,
      blend: source.blend,
      uvLayers,
    });
    for (const node of compiled.unsupported) this.unsupported.push(`${name}: ${node}`);

    const uniforms: Record<string, THREE.IUniform> = { ...this.shared };
    for (const s of compiled.samplers)
      uniforms[s.uniform] = { value: this.sampler(s.texture, s.extension, s.interpolation) };
    for (const a of compiled.attributes) {
      const uniform = this.attributes.get(a.name);
      if (!uniform) this.unsupported.push(`${name}: attribute "${a.name}"`);
      uniforms[a.uniform] = uniform ?? { value: new THREE.Vector3() };
    }

    const material = new THREE.ShaderMaterial({
      name,
      uniforms,
      vertexShader: vertexShader(compiled),
      fragmentShader: compiled.fragmentShader,
      side: source.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
      forceSinglePass: true,
    });
    if (source.blend === "multiply") {
      material.transparent = true;
      material.depthWrite = false;
      material.blending = THREE.CustomBlending;
      material.blendSrc = THREE.DstColorFactor;
      material.blendDst = THREE.ZeroFactor;
      material.blendSrcAlpha = THREE.ZeroFactor;
      material.blendDstAlpha = THREE.OneFactor;
    } else if (source.blend === "alpha") {
      material.transparent = true;
    }
    this.cache.set(key, material);
    return material;
  }
}
