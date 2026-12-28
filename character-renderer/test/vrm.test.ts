import * as THREE from "three";
import { beforeAll, describe, expect, it } from "vitest";
import type { CharacterPack } from "../src/pack";
import { loadVrm, VrmBody } from "../src/vrm";

/** The bones a VRM must have, each with its parent and place in the T-pose. */
const BONES: [string, string | null, number[]][] = [
  ["hips", null, [0, 1, 0]],
  ["spine", "hips", [0, 1.1, 0]],
  ["head", "spine", [0, 1.5, 0]],
  ...(["left", "right"] as const).flatMap((side): [string, string, number[]][] => {
    const x = side === "left" ? 1 : -1;
    return [
      [`${side}UpperArm`, "spine", [0.2 * x, 1.4, 0]],
      [`${side}LowerArm`, `${side}UpperArm`, [0.5 * x, 1.4, 0]],
      [`${side}Hand`, `${side}LowerArm`, [0.8 * x, 1.4, 0]],
      [`${side}UpperLeg`, "hips", [0.1 * x, 0.9, 0]],
      [`${side}LowerLeg`, `${side}UpperLeg`, [0.1 * x, 0.5, 0]],
      [`${side}Foot`, `${side}LowerLeg`, [0.1 * x, 0.1, 0]],
    ];
  }),
  ["tail", "hips", [0, 1, -0.3]],
];

/** A skeleton whose bones all rest turned by `twist`, as Blender's do. */
function skeleton(twist: THREE.Quaternion) {
  const index = new Map(BONES.map(([name], i) => [name, i]));
  const nodes = BONES.map(([name, parent, at]) => {
    const from = parent ? BONES[index.get(parent)!]![2] : [0, 0, 0];
    const offset = new THREE.Vector3(...at).sub(new THREE.Vector3(...from));
    if (parent) offset.applyQuaternion(twist.clone().invert());
    return {
      name: `Rig ${name}`,
      translation: offset.toArray(),
      rotation: parent ? [0, 0, 0, 1] : twist.toArray(),
      children: BONES.flatMap(([, p], i) => (p === name ? [i] : [])),
    };
  });
  return nodes.map(({ children, ...node }) => (children.length ? { ...node, children } : node));
}

const humanBones = Object.fromEntries(BONES.slice(0, -1).map(([name], node) => [name, { node }]));

function file(gltf: object, data = new Float32Array()): string {
  const bytes = Buffer.from(data.buffer);
  const uri = `data:application/octet-stream;base64,${bytes.toString("base64")}`;
  const json = { asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], ...gltf };
  const whole = bytes.length ? { ...json, buffers: [{ byteLength: bytes.length, uri }] } : json;
  return `data:model/gltf+json;base64,${Buffer.from(JSON.stringify(whole)).toString("base64")}`;
}

const model = (twist: THREE.Quaternion) =>
  file({
    nodes: skeleton(twist),
    extensionsUsed: ["VRMC_vrm"],
    extensions: {
      VRMC_vrm: {
        specVersion: "1.0",
        meta: { name: "Mika", authors: ["test"], licenseUrl: "https://vrm.dev/licenses/1.0/" },
        humanoid: { humanBones },
        expressions: { preset: { happy: {}, aa: {}, blink: {} }, custom: { smug: { overrideBlink: "block" } } },
      },
    },
  });

/** Turns the left arm and the tail by a quarter, in one second. */
function animation(twist: THREE.Quaternion): string {
  const quarter = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.PI / 2);
  // The same turn about the character's axes, as the turned bones see it.
  const local = twist.clone().invert().multiply(quarter).multiply(twist);
  const data = new Float32Array([0, 1, 0, 0, 0, 1, ...local.toArray()]);
  const arm = BONES.findIndex(([name]) => name === "leftUpperArm");
  const channel = (node: number) => ({ sampler: 0, target: { node, path: "rotation" } });
  return file(
    {
      nodes: skeleton(twist),
      bufferViews: [
        { buffer: 0, byteOffset: 0, byteLength: 8 },
        { buffer: 0, byteOffset: 8, byteLength: 32 },
      ],
      accessors: [
        { bufferView: 0, componentType: 5126, count: 2, type: "SCALAR", min: [0], max: [1] },
        { bufferView: 1, componentType: 5126, count: 2, type: "VEC4" },
      ],
      animations: [{ name: "lower", samplers: [{ input: 0, output: 1 }], channels: [channel(arm), channel(BONES.length - 1)] }],
      extensionsUsed: ["VRMC_vrm_animation"],
      extensions: { VRMC_vrm_animation: { specVersion: "1.0", humanoid: { humanBones } } },
    },
    data,
  );
}

const straight = new THREE.Quaternion();
const turned = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.4, 1.1, -0.7));

function playToEnd({ scene, clips }: CharacterPack): void {
  const mixer = new THREE.AnimationMixer(scene);
  const action = mixer.clipAction(clips[0]!).setLoop(THREE.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();
  mixer.update(1);
  scene.updateMatrixWorld(true);
}

beforeAll(() => {
  // Node has no progress events, which three.js reports loading with.
  globalThis.ProgressEvent ??= class extends Event {} as never;
});

describe("a VRM without a profile", () => {
  it("gets its name, moods and mouth shapes from the model", async () => {
    const { profile, nodes } = await loadVrm(model(straight));
    expect(profile.name).toBe("Mika");
    expect(Object.keys(profile.expressions)).toEqual(["neutral", "happy", "smug"]);
    expect(profile.expressions.smug).toEqual({ morphs: { smug: 1 }, blink: false });
    expect(profile.visemes).toEqual({ aa: { aa: 1 } });
    expect(nodes.get("head")).toBe(nodes.get("Rig head"));
  });

  it("keeps what a profile says", async () => {
    const { profile } = await loadVrm(model(straight), { name: "Miku", blink: {} });
    expect(profile).toMatchObject({ name: "Miku", blink: {}, visemes: { aa: { aa: 1 } } });
  });
});

describe("a VRM animation", () => {
  it("moves models whose bones rest differently", async () => {
    for (const [rig, clip] of [[straight, turned], [turned, straight], [turned, turned]] as const) {
      const pack = await loadVrm(model(rig), { clips: [animation(clip)] });
      expect(pack.clips.map(({ name }) => name)).toEqual(["lower"]);
      playToEnd(pack);
      const hand = pack.nodes.get("leftHand")!.getWorldPosition(new THREE.Vector3());
      expect(hand.distanceTo(new THREE.Vector3(0.2, 0.8, 0))).toBeLessThan(1e-3);
    }
  });

  it("moves extra bones only on the model it was made for", async () => {
    const tail = ({ clips, nodes }: CharacterPack) => clips[0]!.tracks.some(({ name }) => name.startsWith(nodes.get("Rig tail")!.name));
    expect(tail(await loadVrm(model(turned), { clips: [animation(turned)] }))).toBe(true);
    expect(tail(await loadVrm(model(turned), { clips: [animation(straight)] }))).toBe(false);
  });
});

describe("expressions", () => {
  it("add to what an animation does, without piling up", async () => {
    const { vrm, profile } = await loadVrm(model(straight));
    const body = new VrmBody(vrm!, profile);
    const happy = vrm!.expressionManager!.getExpression("happy")!;
    happy.weight = 0.25;
    for (let i = 0; i < 3; i++) {
      body.express(new Map([["happy", 0.5]]), { yaw: 0, pitch: 0 });
      expect(happy.weight).toBeCloseTo(0.75);
      body.restore();
      expect(happy.weight).toBeCloseTo(0.25);
    }
  });
});
