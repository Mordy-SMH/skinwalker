import * as THREE from "three";
import { blend } from "./blend";
import { Face } from "./face";
import { Gaze, turnInRootSpace } from "./gaze";
import { LipSync } from "./lipsync";
import { CharacterMaterials } from "./materials";
import type { Look } from "./look";
import { loadPack, type CharacterPack, type ShaderPack, type Weights } from "./pack";
import { VrmBody, VrmLook } from "./vrm";

/** "standing" is for tall, narrow places: the whole body as large as the width allows, with the feet at the bottom. */
export type Framing = "full" | "bust" | "face" | "standing";

export interface CharacterViewOptions {
  framing?: Framing;
  /** CSS color behind the character. Leave out for a transparent background. */
  background?: string;
  /**
   * Pixels drawn for each CSS pixel. The default is at least 2 even on ordinary
   * screens, because the hard edges inside toon shading are not smoothed by
   * antialiasing. Lower it on slow machines.
   */
  pixelRatio?: number;
}

export interface PlayOptions {
  loop?: boolean;
  /** Seconds to blend from whatever is playing now. */
  fade?: number;
  speed?: number;
}

export interface TouchDetail {
  /** A region named in the character's profile, or "body". */
  region: string;
  point: THREE.Vector3;
}

interface ViewEvents {
  touch: TouchDetail;
  load: { name: string };
}

/** What must fit, as shares of the character's height, and where its middle is. */
const FRAMES: Record<Framing, { height: number; width: number; center: number | "feet" }> = {
  full: { height: 1.12, width: 0.62, center: 0.5 },
  bust: { height: 0.42, width: 0.34, center: 0.82 },
  face: { height: 0.24, width: 0.19, center: 0.9 },
  standing: { height: 1.08, width: 0.37, center: "feet" },
};

/** One loaded character: its pack, its materials and what drives it. */
class Character {
  readonly root = new THREE.Group();
  readonly look: Look;
  readonly face: Face;
  readonly gaze: Gaze;
  readonly mixer: THREE.AnimationMixer;
  readonly size = new THREE.Box3();
  /** What the body is moving towards. Null is the default pose. */
  action: THREE.AnimationAction | null = null;
  fade = 0.3;
  /** How much of each animation shows right now. */
  readonly shares = new Map<THREE.AnimationAction, number>();

  private readonly morphs: { influences: number[]; base: number[]; indices: Map<string, number> }[] = [];
  private readonly turned: { node: THREE.Object3D; base: THREE.Quaternion }[];
  private readonly breath: { node: THREE.Object3D; degrees: number }[];
  private readonly vrm: VrmBody | null;
  private time = 0;

  constructor(
    readonly pack: CharacterPack | ShaderPack,
    anisotropy: number,
  ) {
    this.root.add(pack.scene);
    this.look = pack.vrm ? new VrmLook(pack.vrm) : new CharacterMaterials(pack as ShaderPack, anisotropy);
    if (this.look.lights.length) this.root.add(...this.look.lights);
    this.vrm = pack.vrm ? new VrmBody(pack.vrm, pack.profile) : null;
    this.face = new Face(pack.profile);
    this.gaze = new Gaze(pack, this.root);
    this.mixer = new THREE.AnimationMixer(pack.scene);

    for (const [name, degrees] of Object.entries(pack.profile.pose ?? {})) {
      const node = pack.nodes.get(name);
      const [x, y, z] = degrees.map(THREE.MathUtils.degToRad) as [number, number, number];
      if (node) turnInRootSpace(node, this.root, new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z)));
    }
    for (const [name, prop] of Object.entries(pack.profile.props ?? {}))
      this.showProp(name, prop.visible ?? true);

    for (const { mesh } of pack.parts) {
      // Bones move meshes well outside the bounds they were loaded with.
      mesh.frustumCulled = false;
      if (mesh.morphTargetInfluences && mesh.morphTargetDictionary)
        this.morphs.push({
          influences: mesh.morphTargetInfluences,
          base: [...mesh.morphTargetInfluences],
          indices: new Map(Object.entries(mesh.morphTargetDictionary)),
        });
    }
    this.breath = (pack.profile.breath ?? []).flatMap(({ bone, degrees }) => {
      const node = pack.nodes.get(bone);
      return node ? [{ node, degrees }] : [];
    });
    this.turned = [...new Set([...this.gaze.bones, ...this.breath.map((b) => b.node)])].map(
      (node) => ({ node, base: node.quaternion.clone() }),
    );
    this.root.updateMatrixWorld(true);
    this.vrm?.rest();
    this.size.setFromObject(pack.scene, true);
  }

  showProp(name: string, visible: boolean): void {
    const prop = this.pack.profile.props?.[name];
    if (!prop) throw new Error(`${this.pack.profile.name} has no prop called "${name}"`);
    for (const { mesh, object } of this.pack.parts)
      if (prop.meshes.includes(object)) mesh.visible = visible;
  }

  update(dt: number): void {
    // The mixer only writes values that changed, so take our own layers off first.
    for (const { node, base } of this.turned) node.quaternion.copy(base);
    for (const { influences, base } of this.morphs)
      for (let i = 0; i < base.length; i++) influences[i] = base[i]!;
    this.vrm?.restore();

    blend(this.shares, this.action, dt / Math.max(this.fade, 1e-3));
    for (const [action, share] of this.shares) {
      action.setEffectiveWeight(share);
      if (share > 0 || action === this.action) continue;
      action.stop();
      this.shares.delete(action);
      // Copies are used once.
      if (!this.pack.clips.includes(action.getClip())) this.mixer.uncacheClip(action.getClip());
    }
    this.mixer.update(dt);

    for (const { node, base } of this.turned) base.copy(node.quaternion);
    this.face.update(dt);
    for (const { influences, base } of this.morphs) {
      for (let i = 0; i < base.length; i++) base[i] = influences[i]!;
      if (this.vrm) influences.fill(0);
    }
    // This sets the shape keys of standard expressions. The rest goes on top.
    this.vrm?.express(this.face.weights, this.gaze.look);
    for (const { influences, base, indices } of this.morphs) {
      if (this.vrm) for (let i = 0; i < base.length; i++) influences[i] = influences[i]! + base[i]!;
      for (const [morph, weight] of this.face.weights) {
        const index = indices.get(morph);
        if (index !== undefined) influences[index] = Math.min(influences[index]! + weight, 1);
      }
    }

    this.time += dt;
    this.root.updateMatrixWorld(true);
    const breath = Math.sin(this.time * 1.7);
    for (const { node, degrees } of this.breath) {
      const angle = THREE.MathUtils.degToRad(-degrees * breath);
      turnInRootSpace(node, this.root, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), angle));
    }
    this.gaze.update(dt);
    this.vrm?.settle(dt);
    this.look.update(dt);
  }

  /** The profile region of whichever bone moves the touched triangle the most. */
  regionAt(hit: THREE.Intersection): string {
    const mesh = hit.object;
    if (!(mesh instanceof THREE.SkinnedMesh) || !hit.face) return "body";
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    let [best, bone] = [-1, 0];
    for (let i = 0; i < 4; i++) {
      const weight = skinWeight!.getComponent(hit.face.a, i);
      if (weight > best) [best, bone] = [weight, skinIndex!.getComponent(hit.face.a, i)];
    }
    const regions = new Map<THREE.Object3D | undefined, string>();
    for (const [region, bones] of Object.entries(this.pack.profile.regions ?? {}))
      for (const name of bones) regions.set(this.pack.nodes.get(name), region);
    let node: THREE.Object3D | null = mesh.skeleton.bones[bone] ?? null;
    for (; node; node = node.parent) {
      const region = regions.get(node);
      if (region) return region;
    }
    return "body";
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.look.dispose();
    for (const { mesh } of this.pack.parts)
      if (mesh instanceof THREE.SkinnedMesh) mesh.skeleton.dispose();
  }
}

/**
 * Draws a character in an element and lets the app act as them.
 *
 *     const view = new CharacterView(element);
 *     await view.load("/characters/name/");
 *     view.setExpression("happy");
 */
export class CharacterView {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(20, 1, 0.05, 100);
  /** The point the camera looks at. Hand it to orbit controls if you add them. */
  readonly focus = new THREE.Vector3(0, 1, 0);

  private character: Character | null = null;
  private lipSync: LipSync | null = null;
  private framing: Framing;
  private lookingAt: "camera" | "pointer" | "ahead" | THREE.Vector3 = "camera";
  private readonly pointer = new THREE.Vector2();
  private readonly gazePoint = new THREE.Vector3();
  private readonly raycaster = new THREE.Raycaster();
  private readonly resizeObserver: ResizeObserver;
  private readonly listeners = new Map<keyof ViewEvents, Set<(detail: never) => void>>();
  private readonly cleanup = new AbortController();
  private lastTime = 0;
  private loads = 0;

  constructor(
    private readonly container: HTMLElement,
    { framing = "full", background, pixelRatio }: CharacterViewOptions = {},
  ) {
    this.framing = framing;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(pixelRatio ?? Math.max(globalThis.devicePixelRatio, 2));
    // Blender's "Standard" view: colors go to the screen untouched by tone mapping.
    this.renderer.toneMapping = THREE.NoToneMapping;
    if (background) this.scene.background = new THREE.Color(background);
    const canvas = this.renderer.domElement;
    canvas.style.display = "block";
    container.append(canvas);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();

    const { signal } = this.cleanup;
    addEventListener("pointermove", (event) => this.pointer.copy(this.toCanvas(event)), { signal });
    let pressed = { x: 0, y: 0 };
    canvas.addEventListener("pointerdown", (event) => (pressed = { x: event.clientX, y: event.clientY }), { signal });
    canvas.addEventListener(
      "click",
      (event) => {
        // The end of a drag, such as orbiting the camera, is not a touch.
        if (Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) < 5)
          this.touch(this.toCanvas(event));
      },
      { signal },
    );
    this.start();
  }

  /**
   * Show a character from a pack's folder or a .vrm file, replacing the current character. Resolves to false if
   * another `load` or `dispose` overtook this one, so it was never shown.
   */
  async load(url: string): Promise<boolean> {
    const turn = ++this.loads;
    const pack = await loadPack(url);
    const next = new Character(pack, this.renderer.capabilities.getMaxAnisotropy());
    if (turn !== this.loads) {
      next.dispose();
      return false;
    }
    const { unsupported } = next.look;
    if (unsupported.length)
      console.warn(`${pack.profile.name}: these shader nodes are not drawn exactly:\n${unsupported.join("\n")}`);
    this.unload();
    this.character = next;
    this.scene.add(next.root);
    this.setFraming(this.framing);
    this.resize();
    this.emit("load", { name: pack.profile.name });
    return true;
  }

  get expressions(): string[] {
    return this.character?.face.expressions ?? [];
  }

  get clips(): string[] {
    return this.character?.pack.clips.map((clip) => clip.name) ?? [];
  }

  get props(): string[] {
    return Object.keys(this.character?.pack.profile.props ?? {});
  }

  /** Ease into an expression. `intensity` runs from 0 to 1. */
  setExpression(name: string, intensity = 1, seconds = 0.3): void {
    this.loaded.face.setExpression(name, intensity, seconds);
  }

  blink(): void {
    this.loaded.face.blink();
  }

  /** Shape the mouth directly, for voices that report visemes. */
  setVisemes(visemes: Weights): void {
    this.loaded.face.setVisemes(visemes);
  }

  /** Move the mouth to a voice as it plays. Pass `null` to stop. */
  setVoice(source: AudioNode | null): void {
    this.lipSync?.dispose();
    this.lipSync = source && new LipSync(source);
    if (!source) this.character?.face.setVisemes({});
  }

  lookAt(target: "camera" | "pointer" | "ahead" | THREE.Vector3): void {
    this.lookingAt = target;
  }

  /** Move the pointer that `lookAt("pointer")` follows, for when it is outside the page. In the page's own pixels. */
  pointAt(clientX: number, clientY: number): void {
    this.pointer.copy(this.toCanvas({ clientX, clientY }));
  }

  /**
   * Whether the character covers this place on the page, given a transparent background.
   * Call it straight after `render`, while the frame can still be read.
   */
  isDrawnAt(clientX: number, clientY: number): boolean {
    const box = this.renderer.domElement.getBoundingClientRect();
    if (clientX < box.left || clientX >= box.right || clientY < box.top || clientY >= box.bottom) return false;
    const gl = this.renderer.getContext();
    const ratio = this.renderer.getPixelRatio();
    const pixel = new Uint8Array(4);
    const [x, y] = [Math.floor((clientX - box.left) * ratio), Math.floor((box.bottom - clientY) * ratio)];
    gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    return pixel[3]! > 64;
  }

  /** Play an animation from the pack. Expressions, blinking and gaze stay on top. */
  play(name: string, { loop = true, fade = 0.3, speed = 1 }: PlayOptions = {}): Promise<void> {
    const character = this.loaded;
    const clip = character.pack.clips.find((c) => c.name === name);
    if (!clip) throw new Error(`Unknown animation "${name}". Available: ${this.clips.join(", ") || "none"}`);
    character.fade = fade;
    let action = character.mixer.clipAction(clip);
    const showing = character.shares.has(action);
    if (loop && showing) {
      // Pick it up where it is. Starting over would make the body jump.
      character.action = action;
      return Promise.resolve();
    }
    // The last time is still fading out, so this time gets its own copy.
    if (showing) action = character.mixer.clipAction(clip.clone());
    action.reset().setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    action.clampWhenFinished = true;
    // It starts at nothing and comes in through the shares.
    character.shares.set(action, 0);
    action.setEffectiveTimeScale(speed).setEffectiveWeight(0);
    character.action = action.play();
    if (loop) return Promise.resolve();
    return new Promise((resolve) => {
      const finished = (event: { action: THREE.AnimationAction }) => {
        if (event.action !== action) return;
        character.mixer.removeEventListener("finished", finished);
        resolve();
      };
      character.mixer.addEventListener("finished", finished);
    });
  }

  /** Go back to the default pose. */
  stop(fade = 0.3): void {
    if (!this.character) return;
    this.character.action = null;
    this.character.fade = fade;
  }

  showProp(name: string, visible: boolean): void {
    this.loaded.showProp(name, visible);
  }

  setLight(light: { yaw?: number; pitch?: number; strength?: number }): void {
    this.loaded.look.setLight(light);
  }

  setOutlines(visible: boolean): void {
    this.loaded.look.setOutlines(visible);
  }

  setFraming(framing: Framing): void {
    this.framing = framing;
    if (!this.character) return;
    const { min, max } = this.character.size;
    const height = max.y - min.y;
    const frame = FRAMES[framing];
    const half = THREE.MathUtils.degToRad(this.camera.fov / 2);
    // In a narrow window, step back until the width fits too.
    const seen = height * Math.max(frame.height, frame.width / this.camera.aspect);
    const center = frame.center === "feet" ? seen / 2 - height * 0.03 : height * frame.center;
    this.focus.set(0, min.y + center, 0);
    const distance = seen / 2 / Math.tan(half);
    this.camera.position.copy(this.focus).add(new THREE.Vector3(0, 0, distance));
    this.camera.lookAt(this.focus);
  }

  on<K extends keyof ViewEvents>(event: K, listener: (detail: ViewEvents[K]) => void): () => void {
    const set = this.listeners.get(event) ?? new Set();
    this.listeners.set(event, set.add(listener as (detail: never) => void));
    return () => void set.delete(listener as (detail: never) => void);
  }

  start(): void {
    this.lastTime = performance.now();
    this.renderer.setAnimationLoop((time) => {
      // Skip ahead gently after the tab has been in the background.
      const dt = Math.min(Math.max(time - this.lastTime, 0) / 1000, 0.1);
      this.lastTime = time;
      this.render(dt);
    });
  }

  /** Stop drawing. Call `start` to carry on, or `render` for single frames. */
  pause(): void {
    this.renderer.setAnimationLoop(null);
  }

  render(dt = 0): void {
    const { character } = this;
    if (character) {
      if (this.lipSync) character.face.setVisemes(this.lipSync.read());
      character.gaze.target = this.gazeTarget();
      character.update(dt);
    }
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.loads++;
    this.pause();
    this.cleanup.abort();
    this.resizeObserver.disconnect();
    this.setVoice(null);
    this.unload();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private get loaded(): Character {
    if (!this.character) throw new Error("No character is loaded yet. Await load() first.");
    return this.character;
  }

  private unload(): void {
    if (!this.character) return;
    this.scene.remove(this.character.root);
    this.character.dispose();
    this.character = null;
  }

  private gazeTarget(): THREE.Vector3 | null {
    if (this.lookingAt === "ahead") return null;
    if (this.lookingAt === "camera") return this.gazePoint.copy(this.camera.position);
    if (this.lookingAt !== "pointer") return this.lookingAt;
    // A point under the cursor, partway between the character and the viewer.
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const distance = this.camera.position.distanceTo(this.focus);
    return this.raycaster.ray.at(distance * 0.6, this.gazePoint);
  }

  private toCanvas(event: { clientX: number; clientY: number }): THREE.Vector2 {
    const box = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(
      ((event.clientX - box.left) / box.width) * 2 - 1,
      1 - ((event.clientY - box.top) / box.height) * 2,
    );
  }

  private touch(at: THREE.Vector2): void {
    if (!this.character) return;
    this.raycaster.setFromCamera(at, this.camera);
    const meshes = this.character.pack.parts.map((part) => part.mesh).filter((mesh) => mesh.visible);
    for (const mesh of meshes) if (mesh instanceof THREE.SkinnedMesh) mesh.computeBoundingSphere();
    const hit = this.raycaster.intersectObjects(meshes, false)[0];
    if (hit) this.emit("touch", { region: this.character.regionAt(hit), point: hit.point });
  }

  private emit<K extends keyof ViewEvents>(event: K, detail: ViewEvents[K]): void {
    for (const listener of this.listeners.get(event) ?? [])
      (listener as (detail: ViewEvents[K]) => void)(detail);
  }

  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.container;
    if (!width || !height) return;
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    const ratio = this.renderer.getPixelRatio();
    this.character?.look.setResolution(width * ratio, height * ratio);
    this.setFraming(this.framing);
  }
}
