import { describe, expect, it } from "vitest";
import { Face } from "../src/face";
import { visemesFromBands } from "../src/lipsync";
import type { Profile } from "../src/pack";

const profile: Profile = {
  name: "Test",
  expressions: {
    neutral: {},
    happy: { smile: 1, brow: 0.5 },
    asleep: { morphs: { lids: 1 }, blink: false },
  },
  visemes: { aa: { open: 0.8 } },
  mouthMorphs: ["smile"],
  blink: { lids: 1 },
};
const run = (face: Face, seconds: number) => {
  for (let t = 0; t < seconds; t += 1 / 60) face.update(1 / 60);
};

describe("Face", () => {
  it("eases into an expression and back out", () => {
    const face = new Face(profile);
    face.autoBlink = false;
    face.setExpression("happy", 0.5);
    face.update(1 / 60);
    expect(face.weights.get("smile")).toBeGreaterThan(0);
    expect(face.weights.get("smile")).toBeLessThan(0.2);
    run(face, 2);
    expect(face.weights.get("smile")).toBeCloseTo(0.5, 2);
    face.setExpression("neutral");
    run(face, 2);
    expect(face.weights.size).toBe(0);
  });

  it("lets talking take over the mouth but not the brows", () => {
    const face = new Face(profile);
    face.autoBlink = false;
    face.setExpression("happy");
    face.setVisemes({ aa: 1 });
    run(face, 2);
    expect(face.weights.get("open")).toBeCloseTo(0.8, 2);
    expect(face.weights.get("smile")).toBeCloseTo(0, 2);
    expect(face.weights.get("brow")).toBeCloseTo(0.5, 2);
  });

  it("blinks by itself, never past fully closed", () => {
    const face = new Face(profile, () => 0.5);
    let most = 0;
    for (let i = 0; i < 600; i++) {
      face.update(1 / 60);
      most = Math.max(most, face.weights.get("lids") ?? 0);
    }
    expect(most).toBe(1);
  });

  it("names the expressions it knows when given a wrong one", () => {
    expect(() => new Face(profile).setExpression("smug")).toThrow(/neutral, happy, asleep/);
  });
});

describe("visemesFromBands", () => {
  it("closes the mouth in silence", () => {
    expect(visemesFromBands({ low: 0, mid: 0, high: 0 }, 0.2).weights).toEqual({});
  });

  it("tells open, high and low vowels apart", () => {
    const strongest = (bands: { low: number; mid: number; high: number }) =>
      Object.entries(visemesFromBands(bands, 0.6).weights).sort((a, b) => b[1] - a[1])[0]![0];
    expect(strongest({ low: 0.3, mid: 0.6, high: 0.1 })).toBe("aa");
    expect(strongest({ low: 0.3, mid: 0.1, high: 0.6 })).toBe("ee");
    expect(strongest({ low: 0.6, mid: 0.1, high: 0.05 })).toBe("ou");
  });
});
