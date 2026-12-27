import { expect, test } from "vitest";
import { blend } from "../src/blend";

const sum = (shares: Map<string, number>) => [...shares.values()].reduce((a, b) => a + b, 0);

test("changing direction halfway never jumps", () => {
  const shares = new Map([["idle", 1]]);
  const run = (active: string | null, steps: number) => {
    for (let i = 0; i < steps; i++) {
      const before = new Map(shares);
      blend(shares, active, 0.1);
      for (const [key, share] of shares) expect(Math.abs(share - (before.get(key) ?? 0))).toBeLessThanOrEqual(0.1 + 1e-9);
    }
  };
  run("wave", 4);
  run("nod", 5);
  expect(sum(shares)).toBeCloseTo(1);
  run("idle", 12);
  expect(shares.get("idle")).toBe(1);
  expect(shares.get("wave")).toBe(0);
  run(null, 12);
  expect(sum(shares)).toBe(0);
});

test("the first animation comes in from the default pose", () => {
  const shares = new Map<string, number>();
  blend(shares, "idle", 0.25);
  expect(shares.get("idle")).toBe(0.25);
});
