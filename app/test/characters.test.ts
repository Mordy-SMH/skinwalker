import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { listCharacters, readCharacter } from "../src/main/characters.ts";

let folder: string;
beforeEach(() => (folder = mkdtempSync(join(tmpdir(), "skinwalker-"))));
afterEach(() => rmSync(folder, { recursive: true }));

/** Write a character's files. Objects under a model's name become the start of a binary glTF file. */
function pack(name: string, files: Record<string, object>): string {
  mkdirSync(join(folder, name));
  for (const [file, content] of Object.entries(files)) {
    const json = Buffer.from(JSON.stringify(content));
    const head = Buffer.alloc(20);
    head.write("glTF");
    head.writeUInt32LE(json.length, 12);
    writeFileSync(join(folder, name, file), file.endsWith(".json") ? json : Buffer.concat([head, json]));
  }
  return join(folder, name);
}

const vrm1 = {
  extensions: { VRMC_vrm: { meta: { name: "Mika" }, expressions: { preset: { happy: {}, aa: {}, blink: {}, lookUp: {} }, custom: { smug: {} } } } },
};
const vrm0 = {
  extensions: {
    VRM: {
      meta: { title: "Rin" },
      blendShapeMaster: { blendShapeGroups: [{ name: "Joy", presetName: "joy" }, { name: "A", presetName: "a" }, { name: "Smug", presetName: "unknown" }] },
    },
  },
};

test("a folder is a character if it holds a pack or a VRM model", () => {
  pack("blender", { "character.json": {} });
  pack("vrm", { "Mika.vrm": vrm1 });
  pack("other", { "notes.json": {} });
  writeFileSync(join(folder, "readme.txt"), "");
  expect(listCharacters(folder)).toEqual(["blender", "vrm"]);
});

test("a VRM model needs no profile", () => {
  const { character, file, problems } = readCharacter(pack("mika", { "Mika.vrm": vrm1 }));
  expect(character).toMatchObject({ name: "Mika", moods: ["neutral", "happy", "smug"], gestures: [] });
  expect({ file, problems }).toEqual({ file: "Mika.vrm", problems: [] });
});

test("version 0 models use today's names for moods", () => {
  const { character } = readCharacter(pack("rin", { "Rin.vrm": vrm0 }));
  expect(character).toMatchObject({ name: "Rin", moods: ["neutral", "happy", "Smug"] });
});

test("a profile overrides what the model says, and its clips count", () => {
  const profile = {
    name: "Miku",
    model: "Mika.vrm",
    clips: ["moves.vrma"],
    animations: { moments: { "touched:head": "nod" }, gestures: { nod: "nod", wave: "wave" } },
  };
  const read = readCharacter(pack("mika", { "Mika.vrm": vrm1, "moves.vrma": { animations: [{ name: "nod" }] }, "profile.json": profile }));
  expect(read.character).toMatchObject({ name: "Miku", moods: ["neutral", "happy", "smug"], gestures: ["nod"] });
  expect({ file: read.file, problems: read.problems }).toEqual({ file: "", problems: [] });
});

test("a pack from Blender still works", () => {
  const files = { "character.json": { model: "model.glb" }, "model.glb": { animations: [{ name: "nod" }] } };
  const profile = { name: "Pip", expressions: { happy: {} }, animations: { gestures: { nod: "nod" } } };
  const { character, file } = readCharacter(pack("pip", { ...files, "profile.json": profile }));
  expect(character).toMatchObject({ name: "Pip", moods: ["happy"], gestures: ["nod"] });
  expect(file).toBe("");
});
