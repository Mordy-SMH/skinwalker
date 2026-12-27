import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync } from "node:fs";
import { join } from "node:path";
import type { Character } from "../core/assistant.ts";
import { readAnimations, type Animations } from "../core/animations.ts";

/** The character packs in a folder, by folder name. */
export function listCharacters(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder).filter((name) => existsSync(join(folder, name, "character.json")));
}

export interface Pack {
  character: Character;
  animations: Animations;
  /** What to fix in the pack, in words. */
  problems: string[];
}

/** Read the parts of a pack that say how the character acts. The page loads the 3D parts itself. */
export function readCharacter(folder: string): Pack {
  const profile = JSON.parse(readFileSync(join(folder, "profile.json"), "utf8"));
  const manifest = JSON.parse(readFileSync(join(folder, "character.json"), "utf8"));
  const models: string[] = [manifest.model, ...(profile.clips ?? [])];
  const clips = new Set(models.flatMap((file) => clipsIn(join(folder, file))));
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
  return { character, animations, problems: problems.map((problem) => `In ${profile.name}'s profile.json: ${problem}`) };
}

/** The names of the animations in a .glb file, from the JSON at its start. */
function clipsIn(path: string): string[] {
  if (!existsSync(path)) return [];
  const file = openSync(path, "r");
  try {
    const header = Buffer.alloc(20);
    readSync(file, header, 0, 20, 0);
    if (header.toString("latin1", 0, 4) !== "glTF") return [];
    const json = Buffer.alloc(header.readUInt32LE(12));
    readSync(file, json, 0, json.length, 20);
    const { animations = [] } = JSON.parse(json.toString("utf8")) as { animations?: { name?: string }[] };
    return animations.flatMap(({ name }) => name ?? []);
  } finally {
    closeSync(file);
  }
}
