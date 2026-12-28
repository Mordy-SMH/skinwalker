import { VRMAnimationLoaderPlugin, createVRMAnimationHumanoidTracks, type VRMAnimation } from "@pixiv/three-vrm-animation";
import { VRMHumanBoneList, VRMLoaderPlugin, VRMUtils, type VRM, type VRMExpression } from "@pixiv/three-vrm";
import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";
import type { Look } from "./look";
import { namesInFile, partsOf, retarget, type CharacterPack, type Profile, type Weights } from "./pack";

/** What a VRM can do without a profile. Bones go by their standard VRM names. */
export function defaultProfile(vrm: VRM): Profile {
  const { meta, expressionManager, lookAt } = vrm;
  const expressions: Profile["expressions"] = { neutral: {} };
  const has = (name: string): boolean => !!expressionManager?.getExpression(name);
  for (const { expressionName: name, isBinary, overrideBlink } of expressionManager?.expressions ?? []) {
    if (NOT_MOODS.has(name)) continue;
    expressions[name] = { morphs: { [name]: 1 }, blink: !isBinary && overrideBlink === "none" };
  }
  const same = (names: string[]): Record<string, Weights> =>
    Object.fromEntries(names.filter(has).map((name) => [name, { [name]: 1 }]));
  const reach = lookAt?.applier as Partial<Record<"rangeMapHorizontalOuter" | "rangeMapVerticalUp", { outputScale: number }>> | undefined;
  const eye = { yaw: reach?.rangeMapHorizontalOuter?.outputScale ?? 9, pitch: reach?.rangeMapVerticalUp?.outputScale ?? 6 };
  return {
    name: ("name" in meta ? meta.name : meta.title) || "Character",
    expressions,
    visemes: same(["aa", "ih", "ou", "ee", "oh"]),
    blink: has("blink") ? { blink: 1 } : {},
    gaze: {
      head: [
        { bone: "neck", yaw: 15, pitch: 8 },
        { bone: "head", yaw: 30, pitch: 16 },
      ],
      eyes: ["leftEye", "rightEye"].map((bone) => ({ bone, ...eye })),
    },
    regions: {
      head: ["neck", "head"],
      leftHand: ["leftLowerArm"],
      rightHand: ["rightLowerArm"],
      torso: ["spine"],
      legs: ["leftUpperLeg", "rightUpperLeg"],
    },
    // A VRM rests with its arms stretched out to the sides.
    pose: { leftUpperArm: [0, 0, -70], rightUpperArm: [0, 0, 70] },
    breath: [
      { bone: "spine", degrees: 0.5 },
      { bone: "neck", degrees: -0.4 },
    ],
  };
}

const NOT_MOODS = new Set([
  ...["neutral", "aa", "ih", "ou", "ee", "oh", "blink", "blinkLeft", "blinkRight"],
  ...["lookUp", "lookDown", "lookLeft", "lookRight"],
]);

/** Load a VRM model, version 0 or 1. The profile only needs what should differ from the defaults. */
export async function loadVrm(url: string, profile: Partial<Profile> = {}, base = url): Promise<CharacterPack> {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  loader.register((parser) => new VRMAnimationLoaderPlugin(parser));
  const [model, extras] = await Promise.all([
    loader.loadAsync(url),
    Promise.all((profile.clips ?? []).map((file) => loader.loadAsync(new URL(file, base).href))),
  ]);
  const vrm = model.userData.vrm as VRM | undefined;
  if (!vrm) throw new Error(`${url} isn't a VRM model.`);

  const names = namesInFile(model);
  const nodes = new Map<string, THREE.Object3D>();
  for (const [object, name] of names) if (!nodes.has(name)) nodes.set(name, object);
  for (const bone of VRMHumanBoneList) {
    const node = vrm.humanoid.getRawBoneNode(bone);
    if (node && !nodes.has(bone)) nodes.set(bone, node);
  }
  const clips = [model, ...extras].flatMap((file) => {
    const animations = file.userData.vrmAnimations as VRMAnimation[] | undefined;
    if (!animations) return retarget(file, nodes);
    return animations.map((animation, i) => standardClip(animation, file, i, vrm, nodes));
  });
  // Version 0 models face the other way.
  VRMUtils.rotateVRM0(vrm);
  return {
    profile: { ...defaultProfile(vrm), ...profile },
    scene: vrm.scene,
    clips,
    nodes,
    parts: partsOf(model.scene, names),
    vrm,
  };
}

/**
 * Fit a VRM animation to this model. The standard bones work on any VRM. Other bones, such as a
 * tail, only move if this model has the very same bone.
 */
function standardClip(
  animation: VRMAnimation,
  file: GLTF,
  index: number,
  vrm: VRM,
  nodes: Map<string, THREE.Object3D>,
): THREE.AnimationClip {
  const tracks: THREE.KeyframeTrack[] = [];
  const { rotation, translation } = createVRMAnimationHumanoidTracks(animation, vrm.humanoid, vrm.meta.metaVersion);
  const [turn, point] = [new THREE.Quaternion(), new THREE.Vector3()];
  for (const [bone, track] of rotation) {
    // The library animates a stand-in skeleton with every bone at zero. Move that onto the real bones,
    // so that these clips blend with everything else that moves them.
    const node = vrm.humanoid.getRawBoneNode(bone);
    if (!node) continue;
    const parent = node.parent!.getWorldQuaternion(new THREE.Quaternion());
    const before = parent.clone().invert();
    const after = parent.multiply(node.quaternion);
    const values = track.values.slice();
    for (let i = 0; i < values.length; i += 4)
      turn.fromArray(values, i).premultiply(before).multiply(after).toArray(values, i);
    tracks.push(new THREE.QuaternionKeyframeTrack(`${node.uuid}.quaternion`, track.times, values));
  }
  for (const [bone, track] of translation) {
    const node = vrm.humanoid.getRawBoneNode(bone);
    if (!node) continue;
    const values = track.values.slice();
    for (let i = 0; i < values.length; i += 3) node.parent!.worldToLocal(point.fromArray(values, i)).toArray(values, i);
    tracks.push(new THREE.VectorKeyframeTrack(`${node.uuid}.position`, track.times, values));
  }
  for (const [name, track] of [...animation.expressionTracks.preset, ...animation.expressionTracks.custom]) {
    const expression = vrm.expressionManager?.getExpression(name);
    if (expression) tracks.push(new THREE.NumberKeyframeTrack(`${expression.uuid}.weight`, track.times, track.values));
  }

  const standard = new Set<string>(
    Object.values((file.parser.json.extensions?.VRMC_vrm_animation?.humanoid?.humanBones ?? {}) as Record<string, { node: number }>)
      .map(({ node }) => file.parser.json.nodes[node].name),
  );
  const source = file.animations[index]!;
  const own = new Map([...namesInFile(file)].map(([object, name]) => [name, object]));
  tracks.push(
    ...retarget({ ...file, animations: [source] } as GLTF, nodes, (name) => {
      const [theirs, ours] = [own.get(name), nodes.get(name)];
      return !standard.has(name) && !!theirs && !!ours && theirs.position.distanceTo(ours.position) < 1e-3;
    })[0]!.tracks,
  );
  return new THREE.AnimationClip(source.name, source.duration, tracks);
}

const STEP = 1 / 60;

/** The parts of a VRM that move by themselves, and its expressions. */
export class VrmBody {
  private readonly expressions: { expression: VRMExpression; base: number }[];
  /** For models that move their eyes with shape keys instead of bones. */
  private readonly eyes: { yaw: number; pitch: number } | null;
  private waiting = 0;

  constructor(
    private readonly vrm: VRM,
    profile: Profile,
  ) {
    this.expressions = (vrm.expressionManager?.expressions ?? []).map((expression) => ({ expression, base: 0 }));
    const byShape = !!vrm.expressionManager?.getExpression("lookLeft") && !vrm.humanoid.getRawBoneNode("leftEye");
    this.eyes = byShape ? (profile.gaze?.eyes?.[0] ?? null) : null;
  }

  /** Take off what `express` added, so that animations start from their own values. */
  restore(): void {
    for (const { expression, base } of this.expressions) expression.weight = base;
  }

  /** Set the shape keys that belong to expressions. `gaze` is in degrees, up and to the character's left. */
  express(weights: ReadonlyMap<string, number>, gaze: { yaw: number; pitch: number }): void {
    const look: Weights = {};
    if (this.eyes) {
      const [x, y] = [gaze.yaw / this.eyes.yaw, gaze.pitch / this.eyes.pitch];
      Object.assign(look, { lookLeft: x, lookRight: -x, lookUp: y, lookDown: -y });
    }
    for (const one of this.expressions) {
      const { expression } = one;
      const name = expression.expressionName;
      one.base = expression.weight;
      expression.weight = Math.min(one.base + (weights.get(name) ?? 0) + Math.max(look[name] ?? 0, 0), 1);
    }
    this.vrm.expressionManager?.update();
  }

  /** Let hair and clothes follow, once the skeleton has moved. */
  settle(dt: number): void {
    this.vrm.nodeConstraintManager?.update();
    // VRM's physics depends on the frame rate, so always take steps of the same size.
    for (this.waiting += dt; this.waiting >= STEP; this.waiting -= STEP) this.vrm.springBoneManager?.update(STEP);
  }

  /** Hang still in the current pose. */
  rest(): void {
    this.vrm.springBoneManager?.reset();
  }
}

/** Draws a VRM with the materials it came with. */
export class VrmLook implements Look {
  readonly unsupported: string[] = [];
  readonly lights: THREE.Object3D[];
  private readonly sun = new THREE.DirectionalLight(0xffffff, Math.PI);

  constructor(private readonly vrm: VRM) {
    this.lights = [this.sun, this.sun.target];
    // Toon materials bring their own shadow color. Realistic ones would be black there.
    if (this.materials().some((material) => material instanceof THREE.MeshStandardMaterial))
      this.lights.push(new THREE.AmbientLight(0xffffff, 1));
    this.setLight({});
  }

  setLight({ yaw = 0, pitch = 0, strength = 1 }): void {
    // From the front and a little above.
    const turn = new THREE.Euler(THREE.MathUtils.degToRad(pitch), THREE.MathUtils.degToRad(yaw), 0, "YXZ");
    this.sun.position.set(0, 0.13, 1).applyEuler(turn);
    this.sun.intensity = Math.PI * strength;
  }

  setOutlines(visible: boolean): void {
    for (const material of this.materials())
      if ((material as { isOutline?: boolean }).isOutline || /outline/i.test(material.name)) material.visible = visible;
  }

  setResolution(): void {}

  update(dt: number): void {
    for (const material of this.vrm.materials ?? []) (material as { update?: (dt: number) => void }).update?.(dt);
  }

  dispose(): void {
    VRMUtils.deepDispose(this.vrm.scene);
  }

  private materials(): THREE.Material[] {
    const found = new Set<THREE.Material>();
    this.vrm.scene.traverse((object) => {
      if (object instanceof THREE.Mesh) for (const material of [object.material].flat()) found.add(material);
    });
    return [...found];
  }
}
