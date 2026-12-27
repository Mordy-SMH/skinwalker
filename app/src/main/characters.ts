import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Character } from "../core/assistant.ts";

/** The character packs in a folder, by folder name. */
export function listCharacters(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder).filter((name) => existsSync(join(folder, name, "character.json")));
}

/** Read the parts of a pack that the brain needs. The page loads the 3D parts itself. */
export function readCharacter(folder: string): Character {
  const profile = JSON.parse(readFileSync(join(folder, "profile.json"), "utf8"));
  const persona = join(folder, "persona.md");
  return {
    name: profile.name,
    moods: Object.keys(profile.expressions ?? {}),
    persona: existsSync(persona) ? readFileSync(persona, "utf8").trim() : `You are ${profile.name}, a friendly companion.`,
  };
}
