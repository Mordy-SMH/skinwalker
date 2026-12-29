import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Heard } from "../src/core/listener.ts";
import { Ears, type EarsStatus } from "../src/main/ears.ts";
import type { Fetch, ModelFile } from "../src/main/speech-model.ts";

/** Stands in for listen.ts. Says how many samples it got. */
const PROGRAM = `
console.log("loading " + process.argv[2]);
process.on("message", (samples) => {
  if (samples?.length === 13) process.exit(1);
  process.send({ hearing: false, text: samples ? samples.constructor.name + " " + samples.length : "forgot" });
});
process.on("disconnect", () => process.exit());
process.send({ ready: true });
`;

const MODEL = "the model's bytes";
const file = (name: string, content = MODEL): ModelFile => ({
  name,
  url: `https://example.com/${name}`,
  bytes: content.length,
  sha256: createHash("sha256").update(content).digest("hex"),
});

let root: string;
let seen: EarsStatus[];
let heard: Heard[];
let fetched: string[];
let answer: Fetch;
let ears: Ears;
const folder = () => join(root, "model");
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "skinwalker-"));
  writeFileSync(join(root, "listen.cjs"), PROGRAM);
  seen = [];
  heard = [];
  fetched = [];
  answer = async () => new Response(MODEL);
  ears = new Ears({
    program: join(root, "listen.cjs"),
    folder: folder(),
    files: [file("a.onnx"), file("b.onnx")],
    fetch: (url, options) => {
      fetched.push(url);
      return answer(url, options);
    },
    log: join(root, "microphone.log"),
    changed: (status) => seen.push(status),
    heard: (message) => heard.push(message),
  });
});
afterEach(() => {
  ears.close();
  rmSync(root, { recursive: true, maxRetries: 5 });
});

const until = (state: EarsStatus["state"]) => vi.waitFor(() => expect(ears.status.state).toBe(state), 5000);

test("gets the model once, then listens", async () => {
  void ears.turn(true);
  await until("on");
  expect(seen.map(({ state, percent }) => [state, percent])).toEqual([
    ["downloading", 0],
    ["downloading", 50],
    ["downloading", 100],
    ["starting", undefined],
    ["on", undefined],
  ]);
  ears.hear(new Float32Array(3));
  ears.hear(null);
  await vi.waitFor(() => expect(heard.map(({ text }) => text)).toEqual(["Float32Array 3", "forgot"]));
  void ears.turn(false);
  expect(ears.status).toEqual({ state: "off" });
  ears.hear(new Float32Array(3));
  void ears.turn(true);
  await until("on");
  expect(fetched).toHaveLength(2);
  expect(readFileSync(join(root, "microphone.log"), "utf8")).toBe(`loading ${folder()}\n`);
});

test("keeps no file that is wrong or cut short, and keeps the good ones", async () => {
  answer = async (url) => new Response(url.endsWith("a.onnx") ? MODEL : "something else");
  await ears.turn(true);
  expect(ears.status).toEqual({ state: "off", problem: expect.stringContaining("b.onnx isn't the file") });
  expect(readdirSync(folder())).toEqual(["a.onnx"]);
  answer = async () => new Response(null, { status: 503 });
  await ears.turn(true);
  expect(ears.status.problem).toContain("example.com answered 503");
  answer = async () => new Response(MODEL);
  await ears.turn(true);
  await until("on");
  expect(fetched.filter((url) => url.endsWith("a.onnx"))).toHaveLength(1);
});

test("turning it off stops the download", async () => {
  let send!: ReadableStreamDefaultController;
  answer = async () => new Response(new ReadableStream({ start: (controller) => void (send = controller) }));
  const turning = ears.turn(true);
  await vi.waitFor(() => expect(existsSync(join(folder(), "a.onnx.part"))).toBe(true));
  void ears.turn(false);
  send.enqueue(new TextEncoder().encode(MODEL));
  await turning;
  expect(ears.status).toEqual({ state: "off" });
  expect(readdirSync(folder())).toEqual([]);
});

test("says so when it crashes, and can start again", async () => {
  mkdirSync(folder());
  for (const name of ["a.onnx", "b.onnx"]) writeFileSync(join(folder(), name), MODEL);
  void ears.turn(true);
  await until("on");
  ears.hear(new Float32Array(13));
  await until("off");
  expect(ears.status.problem).toContain("microphone.log");
  void ears.turn(true);
  await until("on");
});
