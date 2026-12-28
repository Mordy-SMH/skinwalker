import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Character } from "../core/assistant.ts";
import { readAnimations, type Animations } from "../core/animations.ts";

/** The character packs in a folder, by folder name. */
export function listCharacters(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder).filter((name) => existsSync(join(folder, name, "character.json")) || !!vrmIn(join(folder, name)));
}

/** The first VRM model in a folder. */
function vrmIn(folder: string): string | undefined {
  if (!statSync(folder).isDirectory()) return undefined;
  return readdirSync(folder).sort().find((file) => /\.vrm$/i.test(file));
}

export interface Pack {
  character: Character;
  animations: Animations;
  /** What the page should load, inside the pack's folder. Empty for the folder itself. */
  file: string;
  /** What to fix in the pack, in words. */
  problems: string[];
}

/** Read the parts of a pack that say how the character acts. The page loads the 3D parts itself. */
export function readCharacter(folder: string): Pack {
  const written = join(folder, "profile.json");
  // A VRM model says enough about itself to go without a profile.
  const file = existsSync(written) ? "" : (vrmIn(folder) ?? "");
  let profile = file ? { model: file } : JSON.parse(readFileSync(written, "utf8"));
  if (profile.model) profile = { ...vrmProfile(join(folder, profile.model)), ...profile };
  const model: string = profile.model ?? JSON.parse(readFileSync(join(folder, "character.json"), "utf8")).model;
  const clips = new Set([model, ...(profile.clips ?? [])].flatMap((clip) => clipsIn(join(folder, clip))));
  const persona = join(folder, "persona.md");
  const { animations, problems } = readAnimations(profile.animations, Object.keys(profile.regions ?? {}));
  const character = {
    name: profile.name,
    moods: Object.keys(profile.expressions ?? {}),
    // The brain isn't told about a gesture until the pack has an animation for it.
    gestures: Object.keys(animations.gestures).filter((name) =>
      animations.gestures[name]!.some((clip) => clip !== null && clips.has(clip)),
    ),
    persona: existsSync(persona) ? readFileSync(persona, "utf8").trim() : `You are ${profile.name}, a friendly companion.`,
  };
  return { character, animations, file, problems: problems.map((problem) => `In ${profile.name}'s profile.json: ${problem}`) };
}

/** What the version 0 presets are called now. */
const RENAMED: Record<string, string> = { joy: "happy", sorrow: "sad", fun: "relaxed" };
/** Expressions the body makes by itself. */
const NOT_MOODS = /^(aa|ih|ou|ee|oh|[aiueo]|blink.*|look(up|down|left|right))$/i;

/** What a VRM model says about itself. The renderer fills in the same names when a profile leaves them out. */
function vrmProfile(path: string): { name: string; expressions: Record<string, object>; regions: Record<string, object> } {
  const { VRMC_vrm: now, VRM: before } = header(path).extensions ?? {};
  const names: string[] = now
    ? Object.values(now.expressions ?? {}).flatMap((group) => Object.keys(group ?? {}))
    : (before?.blendShapeMaster?.blendShapeGroups ?? []).map(({ presetName, name }) =>
        !presetName || presetName === "unknown" ? name : (RENAMED[presetName] ?? presetName),
      );
  const moods = new Set(["neutral", ...names.filter((name) => !NOT_MOODS.test(name))]);
  return {
    name: now?.meta?.name || before?.meta?.title || "Character",
    expressions: Object.fromEntries([...moods].map((name) => [name, {}])),
    regions: { head: {}, leftHand: {}, rightHand: {}, torso: {}, legs: {} },
  };
}

/** The names of the animations in a .glb, .vrm or .vrma file. */
function clipsIn(path: string): string[] {
  return (header(path).animations ?? []).flatMap(({ name }) => name ?? []);
}

interface Header {
  animations?: { name?: string }[];
  extensions?: {
    VRMC_vrm?: { meta?: { name?: string }; expressions?: Record<string, object> };
    VRM?: { meta?: { title?: string }; blendShapeMaster?: { blendShapeGroups?: { name: string; presetName?: string }[] } };
  };
}

/** The JSON at the start of a binary glTF file. */
function header(path: string): Header {
  if (!existsSync(path)) return {};
  const file = openSync(path, "r");
  try {
    const header = Buffer.alloc(20);
    readSync(file, header, 0, 20, 0);
    if (header.toString("latin1", 0, 4) !== "glTF") return {};
    const json = Buffer.alloc(header.readUInt32LE(12));
    readSync(file, json, 0, json.length, 20);
    return JSON.parse(json.toString("utf8")) as Header;
  } finally {
    closeSync(file);
  }
}
