import type * as THREE from "three";

/** How a character is drawn. Each kind of pack brings its own. */
export interface Look {
  /** Parts of the materials that can't be drawn exactly, in words. */
  readonly unsupported: string[];
  /** Lights to put in the scene with the character. */
  readonly lights: THREE.Object3D[];
  /** Turn the light around the character, in degrees, and scale its strength. */
  setLight(light: { yaw?: number; pitch?: number; strength?: number }): void;
  setOutlines(visible: boolean): void;
  setResolution(width: number, height: number): void;
  /** Call once the skeleton has moved, before drawing. */
  update(dt: number): void;
  dispose(): void;
}
