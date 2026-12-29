import { beforeEach, expect, test } from "vitest";
import { Listener, LONG, PAUSE, RATE, type Heard, type SpeechFinder } from "../src/core/listener.ts";

/** Finds speech where the test says it is. */
class Finder implements SpeechFinder {
  talking = false;
  parts: { start: number; samples: Float32Array }[] = [];
  resets = 0;
  acceptWaveform() {}
  isDetected = () => this.talking;
  isEmpty = () => !this.parts.length;
  front = () => this.parts[0]!;
  pop = () => void this.parts.shift();
  reset = () => void this.resets++;
}

let finder: Finder;
let words: string[];
let told: Heard[];
let listener: Listener;
beforeEach(() => {
  finder = new Finder();
  words = [];
  told = [];
  listener = new Listener(finder, () => words.shift() ?? "", (heard) => told.push(heard));
});

const hear = (seconds: number) => listener.hear(new Float32Array(seconds * RATE));
/** The finder is done with a part this long, which holds these words. */
function part(seconds: number, text: string): void {
  finder.talking = false;
  finder.parts.push({ start: 0, samples: new Float32Array(seconds * RATE) });
  words.push(text);
}

test("a pause ends a message", () => {
  hear(1);
  expect(told).toEqual([]);
  finder.talking = true;
  hear(1);
  hear(1);
  expect(told).toEqual([{ hearing: true }]);
  part(2, " Hi, Pip. ");
  hear(0.1);
  expect(told.slice(1)).toEqual([{ hearing: false, text: "Hi, Pip." }]);
  hear(5);
  expect(told).toHaveLength(2);
});

test("a noise without words isn't a message", () => {
  finder.talking = true;
  hear(1);
  part(1, "");
  hear(0.1);
  expect(told).toEqual([{ hearing: true }, { hearing: false }]);
});

test("a long message that was cut stays one message", () => {
  finder.talking = true;
  hear(1);
  part(LONG + 1, "First half");
  hear(0.1);
  finder.talking = true;
  hear(1);
  part(3, "second half.");
  hear(0.1);
  expect(told).toEqual([{ hearing: true }, { hearing: false, text: "First half second half." }]);
});

test("a cut at the very end still sends the message", () => {
  finder.talking = true;
  hear(1);
  part(LONG + 1, "All of it.");
  hear(0.1);
  expect(told).toHaveLength(1);
  hear(PAUSE);
  expect(told.at(-1)).toEqual({ hearing: false, text: "All of it." });
});

test("forgets a message that isn't over", () => {
  finder.talking = true;
  hear(1);
  part(LONG + 1, "Never mind");
  hear(0.1);
  listener.forget();
  hear(PAUSE);
  expect(finder.resets).toBe(1);
  expect(told).toEqual([{ hearing: true }, { hearing: false }]);
});

test("adds the moment before, but nothing twice", () => {
  const sounds: number[][] = [];
  listener = new Listener(finder, (samples) => (sounds.push([samples.length / RATE, samples[0]!]), "words"), () => {});
  for (let second = 0; second < 10; second++) listener.hear(new Float32Array(RATE).fill(second));
  finder.talking = true;
  for (let second = 10; second < 13; second++) listener.hear(new Float32Array(RATE).fill(second));
  const found = (start: number, seconds: number) =>
    finder.parts.push({ start: start * RATE, samples: new Float32Array(seconds * RATE).fill(-1) });
  found(10, 2);
  found(12.25, 0.5);
  hear(0.1);
  expect(sounds).toEqual([
    [2.5, 9],
    [0.75, 12],
  ]);
});
