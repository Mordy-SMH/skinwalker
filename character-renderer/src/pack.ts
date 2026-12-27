import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";
import type { Graph } from "./graph/types";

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
  manifest: Manifest;
  profile: Profile;
  scene: THREE.Group;
  textures: THREE.Texture[];
  clips: THREE.AnimationClip[];
  /** Everything in the model, by the name it has in Blender. */
  nodes: Map<string, THREE.Object3D>;
  /** Each drawn mesh with the Blender object and material it came from. */
  parts: { mesh: THREE.Mesh; object: string; material: string }[];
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

/** three.js cleans up node names. Get back to the ones used in Blender. */
function namesInBlender(gltf: GLTF): Map<THREE.Object3D, string> {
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
function retarget(gltf: GLTF, nodes: Map<string, THREE.Object3D>): THREE.AnimationClip[] {
  const byCleanName = new Map<string, string>();
  for (const [object, name] of namesInBlender(gltf)) byCleanName.set(object.name, name);
  return gltf.animations.map((clip) => {
    const tracks = clip.tracks.flatMap((track) => {
      const { nodeName, propertyName } = THREE.PropertyBinding.parseTrackName(track.name);
      const target = nodes.get(byCleanName.get(nodeName) ?? nodeName);
      if (!target) return [];
      const copy = track.clone();
      copy.name = `${target.name}.${propertyName}`;
      return [copy];
    });
    return new THREE.AnimationClip(clip.name, clip.duration, tracks);
  });
}

/** Load a character pack from a folder URL. */
export async function loadPack(url: string): Promise<CharacterPack> {
  const base = new URL(url.endsWith("/") ? url : `${url}/`, globalThis.location?.href).href;
  const [manifest, profile] = await Promise.all([
    json<Manifest>(new URL("character.json", base).href),
    json<Profile>(new URL("profile.json", base).href),
  ]);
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

  const names = namesInBlender(model);
  const nodes = new Map<string, THREE.Object3D>();
  for (const [object, name] of names) if (!nodes.has(name)) nodes.set(name, object);

  const parts: CharacterPack["parts"] = [];
  model.scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    // A mesh with several materials loads as a group with one child for each.
    const name = names.get(object) ?? (object.parent && names.get(object.parent)) ?? object.name;
    const material = (object.material as THREE.Material).name.replace(/^pack:/, "");
    parts.push({ mesh: object, object: name, material });
  });

  return {
    manifest,
    profile,
    scene: model.scene,
    textures,
    clips: [...retarget(model, nodes), ...extraClips.flatMap((clip) => retarget(clip, nodes))],
    nodes,
    parts,
  };
}
