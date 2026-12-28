import { expect, test } from "vitest";
import { feetOf, place, readSpot, type Screen } from "../src/core/spot.ts";

const main: Screen = {
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  workArea: { x: 0, y: 0, width: 1920, height: 1040 },
};
const left: Screen = {
  bounds: { x: -1280, y: 0, width: 1280, height: 720 },
  workArea: { x: -1280, y: 0, width: 1280, height: 680 },
};

test("the first time, the character stands on the taskbar in the right corner", () => {
  const { x, y, width, height } = place({}, [main, left]);
  expect([x + width, y + height]).toEqual([1920, 1040]);
  expect(height).toBe(468);
});

test("the character comes back to the same place, on any screen", () => {
  for (const feet of [{ x: 700, y: 900 }, { x: -600, y: 650 }]) {
    const spot = { feet, size: "small" } as const;
    expect(feetOf(place(spot, [main, left]))).toEqual(feet);
  }
});

test("a new size keeps the feet where they are", () => {
  const feet = { x: 700, y: 900 };
  expect(place({ feet, size: "large" }, [main]).height).toBeGreaterThan(place({ feet, size: "small" }, [main]).height);
  expect(feetOf(place({ feet, size: "large" }, [main]))).toEqual(feet);
});

test("the character stays within reach when their screen is gone or they were dragged off it", () => {
  for (const feet of [{ x: -600, y: 650 }, { x: 9000, y: 9000 }, { x: 5, y: -400 }]) {
    const { x, y, width, height } = place({ feet }, [main]);
    expect(x + width / 2).toBeGreaterThanOrEqual(0);
    expect(x + width / 2).toBeLessThanOrEqual(1920);
    expect(y + height / 2).toBeGreaterThanOrEqual(0);
    expect(y + height / 2).toBeLessThanOrEqual(1080);
  }
});

test("mistakes in settings.json are left out", () => {
  const plain = { hidden: false, size: "medium" };
  for (const written of [undefined, null, 5, "big", { hidden: "no", size: "huge", feet: { x: "1", y: 2 } }, { size: "toString", feet: 3 }])
    expect(readSpot(written)).toEqual(plain);
  const good = { hidden: true, size: "large", feet: { x: 1, y: 2 } };
  expect(readSpot(good)).toEqual(good);
});
