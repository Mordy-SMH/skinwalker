import * as THREE from "three";
import { approach } from "./face";
import type { CharacterPack, TurningBone } from "./pack";

interface Joint extends TurningBone {
  node: THREE.Object3D;
}

const UP = new THREE.Vector3(0, 1, 0);
const RIGHT = new THREE.Vector3(1, 0, 0);

/** Turns eyes and head towards a point. The eyes lead and the head follows. */
export class Gaze {
  /** Where to look, in world space. `null` looks straight ahead. */
  target: THREE.Vector3 | null = null;
  private readonly head: Joint[];
  private readonly eyes: Joint[];
  /** Where the eyes point next to the head, in degrees. Positive is up, and to the character's left. */
  readonly look = { yaw: 0, pitch: 0 };
  private readonly now = { headYaw: 0, headPitch: 0, eyeYaw: 0, eyePitch: 0 };
  private readonly eyeReach: { yaw: number; pitch: number };
  private readonly origin = new THREE.Vector3();
  private readonly toTarget = new THREE.Vector3();

  constructor(
    pack: CharacterPack,
    private readonly root: THREE.Object3D,
  ) {
    const joints = (list: TurningBone[] = []): Joint[] =>
      list.flatMap((turn) => {
        const node = pack.nodes.get(turn.bone);
        return node ? [{ ...turn, node }] : [];
      });
    this.head = joints(pack.profile.gaze?.head);
    this.eyes = joints(pack.profile.gaze?.eyes);
    this.eyeReach = pack.profile.gaze?.eyes?.[0] ?? { yaw: 0, pitch: 0 };
  }

  /** The bones this moves, so that the caller can restore them. */
  get bones(): THREE.Object3D[] {
    return [...this.head, ...this.eyes].map((joint) => joint.node);
  }

  update(dt: number): void {
    const anchor = this.eyes[0]?.node ?? this.head[this.head.length - 1]?.node;
    if (!anchor) return;
    let [yaw, pitch] = [0, 0];
    if (this.target) {
      if (this.eyes.length > 1) {
        const other = this.eyes[1]!.node.getWorldPosition(this.toTarget);
        anchor.getWorldPosition(this.origin).add(other).multiplyScalar(0.5);
      } else anchor.getWorldPosition(this.origin);
      this.root.worldToLocal(this.origin);
      this.root.worldToLocal(this.toTarget.copy(this.target)).sub(this.origin);
      const { x, y, z } = this.toTarget;
      yaw = THREE.MathUtils.radToDeg(Math.atan2(x, z));
      pitch = THREE.MathUtils.radToDeg(Math.atan2(y, Math.hypot(x, z)));
      // Don't twist round to stare at something behind.
      const behind = THREE.MathUtils.smoothstep(Math.abs(yaw), 100, 150);
      yaw *= 1 - behind;
      pitch *= 1 - behind;
    }
    const reach = (joints: Joint[], axis: "yaw" | "pitch") =>
      joints.reduce((total, joint) => total + joint[axis], 0);
    const limit = (value: number, by: number) => THREE.MathUtils.clamp(value, -by, by);

    const now = this.now;
    now.headYaw = approach(now.headYaw, limit(yaw * 0.7, reach(this.head, "yaw")), 5, dt);
    now.headPitch = approach(now.headPitch, limit(pitch * 0.7, reach(this.head, "pitch")), 5, dt);
    const { yaw: eyeYaw, pitch: eyePitch } = this.eyeReach;
    now.eyeYaw = approach(now.eyeYaw, limit(yaw - now.headYaw, eyeYaw), 18, dt);
    now.eyePitch = approach(now.eyePitch, limit(pitch - now.headPitch, eyePitch), 18, dt);

    this.look.yaw = now.eyeYaw;
    this.look.pitch = now.eyePitch;

    const [totalYaw, totalPitch] = [reach(this.head, "yaw") || 1, reach(this.head, "pitch") || 1];
    for (const joint of this.head)
      turn(
        joint.node,
        this.root,
        (now.headYaw * joint.yaw) / totalYaw,
        (now.headPitch * joint.pitch) / totalPitch,
      );
    for (const joint of this.eyes) turn(joint.node, this.root, now.eyeYaw, now.eyePitch);
  }
}

const rootTurn = new THREE.Quaternion();
const parentTurn = new THREE.Quaternion();
const change = new THREE.Quaternion();
const step = new THREE.Quaternion();

/** Turn a bone about the character's own axes, whichever way the bone itself points. */
export function turnInRootSpace(
  node: THREE.Object3D,
  root: THREE.Object3D,
  rotation: THREE.Quaternion,
): void {
  node.parent!.getWorldQuaternion(parentTurn);
  root.getWorldQuaternion(rootTurn);
  // local' = parent⁻¹ · root · rotation · root⁻¹ · parent · local
  const toRoot = rootTurn.clone().invert().multiply(parentTurn);
  node.quaternion.premultiply(toRoot.clone().invert().multiply(rotation).multiply(toRoot));
  node.updateMatrixWorld(true);
}

function turn(node: THREE.Object3D, root: THREE.Object3D, yaw: number, pitch: number): void {
  change.setFromAxisAngle(UP, THREE.MathUtils.degToRad(yaw));
  step.setFromAxisAngle(RIGHT, THREE.MathUtils.degToRad(-pitch));
  turnInRootSpace(node, root, change.multiply(step));
}
