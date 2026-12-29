import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Voice, type VoiceStatus } from "../src/main/voice.ts";

/** Stands in for Python running voice.py. Says every text back as its letters' codes. */
const PROGRAM = `#!${process.execPath}
const { createInterface } = require("node:readline");
const answer = (message) => console.log(JSON.stringify(message));
console.error("loading");
if (process.env.FAKE_VOICE === "broken") answer({ error: "No card." });
else answer({ ready: true });
createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, text } = JSON.parse(line);
  if (text === "crash") process.exit(1);
  if (text === "bad") return answer({ id, error: "Too hard." });
  answer({ id, rate: 24000, samples: Buffer.from(Int16Array.from(text, (letter) => letter.charCodeAt(0)).buffer).toString("base64") });
});
`;

let root: string;
let seen: VoiceStatus[];
let voice: Voice;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "skinwalker-"));
  const [folder, character] = [join(root, "voice"), join(root, "pip")];
  for (const path of [character, join(folder, "model"), join(folder, ".venv/bin")]) mkdirSync(path, { recursive: true });
  for (const file of ["voice.wav", "voice.txt"]) writeFileSync(join(character, file), "");
  writeFileSync(join(folder, "model/model.safetensors"), "");
  writeFileSync(join(folder, ".venv/bin/python"), PROGRAM);
  chmodSync(join(folder, ".venv/bin/python"), 0o755);
  seen = [];
  voice = new Voice({ folder, character, name: "Pip", log: join(root, "voice.log"), changed: (status) => seen.push(status) });
});
afterEach(() => {
  voice.turn(false);
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true });
});

const until = (state: VoiceStatus["state"]) => vi.waitFor(() => expect(seen.at(-1)?.state).toBe(state), 5000);

// The stand-in is a script, which Windows can't start under Python's name.
test.skipIf(process.platform === "win32")("speaks while it is on", async () => {
  expect(await voice.speak("hi")).toBeNull();
  voice.turn(true);
  await until("on");
  const sound = await voice.speak("hé");
  expect(sound?.rate).toBe(24000);
  expect([...new Int16Array(sound!.samples)]).toEqual([104, 233]);
  expect(await voice.speak("bad")).toBeNull();
  expect(voice.status).toMatchObject({ state: "on", problem: expect.stringContaining("Too hard.") });
  voice.turn(false);
  expect(voice.status).toEqual({ state: "off" });
  expect(readFileSync(join(root, "voice.log"), "utf8")).toBe("loading\n");
});

test.skipIf(process.platform === "win32")("a crash doesn't leave anyone waiting", async () => {
  voice.turn(true);
  await until("on");
  expect(await Promise.all([voice.speak("crash"), voice.speak("hi")])).toEqual([null, null]);
  await until("off");
  expect(voice.status.problem).toContain("voice.log");
  voice.turn(true);
  await until("on");
  expect(await voice.speak("hi")).not.toBeNull();
});

test.skipIf(process.platform === "win32")("says why it can't start", async () => {
  vi.stubEnv("FAKE_VOICE", "broken");
  voice.turn(true);
  await until("off");
  expect(voice.status.problem).toBe("The voice couldn't start. No card.");
});

test("says what is missing", () => {
  rmSync(join(root, "voice/.venv"), { recursive: true });
  voice.turn(true);
  expect(seen).toEqual([{ state: "off", problem: expect.stringContaining("npm run setup-voice") }]);
  rmSync(join(root, "pip/voice.txt"));
  expect(voice.missing).toContain("Pip has no voice yet");
});
