import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

// Character packs stay outside the repository's tracked files. See README.md.
const characters = resolve(import.meta.dirname, process.env.CHARACTERS ?? "../characters");
const names = existsSync(characters)
  ? readdirSync(characters, { withFileTypes: true })
      .filter((entry) => existsSync(resolve(characters, entry.name, "character.json")))
      .map((entry) => entry.name)
  : [];

export default defineConfig({
  root: "demo",
  publicDir: characters,
  define: { __CHARACTERS__: JSON.stringify(names) },
  build: { outDir: "../dist", emptyOutDir: true, copyPublicDir: false },
  test: { root: import.meta.dirname, include: ["test/**/*.test.ts"] },
});
