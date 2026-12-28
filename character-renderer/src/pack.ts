import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";
import type { VRM } from "@pixiv/three-vrm";
import type { Graph } from "./graph/types";
import { loadVrm } from "./vrm";

export type Weights = Record<string, number>;

/** character.json, written by tools/export_character.py. */
export interface Manifest {
  version: number;
  model: string;
  textures: { file: string; srgb: boolean }[];
  materials: Record<
    string,
    { doubleSided: boolean; blend: "opaque" | "alpha" | "multiply"; graph: Graph }
  >;
  /** Materials that only draw outlines. */
  outlines: string[];
  uvLayers: Record<string, { names: string[]; active: number }>;
  /** Directions point towards the light, in Blender's Z-up axes. */
  lights: { direction: number[]; color: number[] }[];
  ambient: number[];
  attributes: Record<string, AttributeBinding>;
}

export type AttributeBinding =
  | { kind: "light"; light: number }
  | { kind: "bone"; bone: string | null; direction: number[] };

export interface Expression {
  morphs: Weights;
  /** Set to false when the expression already closes the eyes. */
  blink?: boolean;
}

export interface TurningBone {
  bone: string;
  /** Furthest turn from rest, in degrees. */
  yaw: number;
  pitch: number;
}

/** profile.json, written by hand. It says what this character's parts mean. */
export interface Profile {
  name: string;
  /** A .vrm file to use instead of character.json. */
  model?: string;
  expressions: Record<string, Expression | Weights>;
  /** Mouth shapes. The lip sync uses aa, ih, ou, ee and oh. */
  visemes?: Record<string, Weights>;
  /** Morphs starting with any of these ease off while the character talks. */
  mouthMorphs?: string[];
  blink?: Weights;
  gaze?: { head?: TurningBone[]; eyes?: TurningBone[] };
  /** Named touch areas. A touch belongs to the nearest listed bone up the skeleton. */
  regions?: Record<string, string[]>;
  /** Meshes that can be shown and hidden together. */
  props?: Record<string, { meshes: string[]; visible?: boolean }>;
  /** Turns applied to the default pose, in degrees about the character's own axes. */
  pose?: Record<string, [number, number, number]>;
  breath?: { bone: string; degrees: number }[];
  /** Extra .glb files holding animations. */
  clips?: string[];
}

export interface CharacterPack {
  profile: Profile;
  scene: THREE.Group;
  clips: THREE.AnimationClip[];
  /** Everything in the model, by the name it has in Blender. */
  nodes: Map<string, THREE.Object3D>;
  /** Each drawn mesh with the Blender object and material it came from. */
  parts: { mesh: THREE.Mesh; object: string; material: string }[];
  /** Set when the model is a VRM. */
  vrm?: VRM;
}

/** A pack with its own shaders, from tools/export_character.py. */
export interface ShaderPack extends CharacterPack {
  manifest: Manifest;
  textures: THREE.Texture[];
}

async function json<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Couldn't load ${url} (${response.status})`);
  return (await response.json()) as T;
}

interface GltfJson {
  nodes?: { name?: string }[];
  materials?: { name?: string }[];
}

/** three.js cleans up node names. Get back to the ones in the file, which are Blender's. */
export function namesInFile(gltf: GLTF): Map<THREE.Object3D, string> {
  const source = gltf.parser.json as GltfJson;
  const names = new Map<THREE.Object3D, string>();
  gltf.scene.traverse((object) => {
    const index = gltf.parser.associations.get(object)?.nodes;
    const name = index === undefined ? undefined : source.nodes?.[index]?.name;
    if (name) names.set(object, name);
  });
  return names;
}

/** Point a clip's tracks at this model, whichever file the clip came from. */
export function retarget(
  gltf: GLTF,
  nodes: Map<string, THREE.Object3D>,
  wanted: (name: string) => boolean = () => true,
): THREE.AnimationClip[] {
  const byCleanName = new Map<string, string>();
  for (const [object, name] of namesInFile(gltf)) byCleanName.set(object.name, name);
  return gltf.animations.map((clip) => {
    const tracks = clip.tracks.flatMap((track) => {
      const { nodeName, propertyName } = THREE.PropertyBinding.parseTrackName(track.name);
      const name = byCleanName.get(nodeName) ?? nodeName;
      const target = nodes.get(name);
      if (!target || !wanted(name)) return [];
      const copy = track.clone();
      copy.name = `${target.name}.${propertyName}`;
      return [copy];
    });
    return new THREE.AnimationClip(clip.name, clip.duration, tracks);
  });
}

/** Each drawn mesh, with the names it has in the file. */
export function partsOf(scene: THREE.Object3D, names: Map<THREE.Object3D, string>): CharacterPack["parts"] {
  const parts: CharacterPack["parts"] = [];
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    // A mesh with several materials loads as a group with one child for each.
    const name = names.get(object) ?? (object.parent && names.get(object.parent)) ?? object.name;
    const [material] = [object.material as THREE.Material | THREE.Material[]].flat();
    parts.push({ mesh: object, object: name, material: material!.name.replace(/^pack:/, "") });
  });
  return parts;
}

/** Load a character from the URL of a folder with a profile.json, or of a .vrm file. */
export async function loadPack(url: string): Promise<CharacterPack | ShaderPack> {
  const here = globalThis.location?.href;
  if (/\.vrm$/i.test(url)) return loadVrm(new URL(url, here).href);
  const base = new URL(url.endsWith("/") ? url : `${url}/`, here).href;
  const profile = await json<Profile>(new URL("profile.json", base).href);
  if (profile.model) return loadVrm(new URL(profile.model, base).href, profile, base);
  return loadShaderPack(base, profile);
}

async function loadShaderPack(base: string, profile: Profile): Promise<ShaderPack> {
  const manifest = await json<Manifest>(new URL("character.json", base).href);
  if (manifest.version !== 1)
    throw new Error(`Character pack version ${manifest.version} isn't supported. Export it again.`);

  const gltfLoader = new GLTFLoader();
  const textureLoader = new THREE.TextureLoader();
  const [model, textures, extraClips] = await Promise.all([
    gltfLoader.loadAsync(new URL(manifest.model, base).href),
    Promise.all(
      manifest.textures.map(async ({ file, srgb }) => {
        const texture = await textureLoader.loadAsync(new URL(file, base).href);
        texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        return texture;
      }),
    ),
    Promise.all(
      (profile.clips ?? []).map((file) => gltfLoader.loadAsync(new URL(file, base).href)),
    ),
  ]);

  const names = namesInFile(model);
  const nodes = new Map<string, THREE.Object3D>();
  for (const [object, name] of names) if (!nodes.has(name)) nodes.set(name, object);

  return {
    manifest,
    profile,
    scene: model.scene,
    textures,
    clips: [...retarget(model, nodes), ...extraClips.flatMap((clip) => retarget(clip, nodes))],
    nodes,
    parts: partsOf(model.scene, names),
  };
}
