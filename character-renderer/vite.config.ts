import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

// Character packs stay outside the repository's tracked files. See README.md.
const characters = resolve(import.meta.dirname, process.env.CHARACTERS ?? "../characters");
/** Where to load each character from, by folder name. */
const urls: Record<string, string> = {};
for (const entry of existsSync(characters) ? readdirSync(characters, { withFileTypes: true }) : []) {
  if (!entry.isDirectory()) continue;
  const files = readdirSync(resolve(characters, entry.name));
  // A VRM model works by itself. Other characters need their profile.
  const file = files.includes("profile.json") ? "" : files.sort().find((name) => /\.vrm$/i.test(name));
  if (file !== undefined) urls[entry.name] = `/${encodeURIComponent(entry.name)}/${encodeURIComponent(file)}`;
}

export default defineConfig({
  root: "demo",
  publicDir: characters,
  define: { __CHARACTERS__: JSON.stringify(urls) },
  build: { outDir: "../dist", emptyOutDir: true, copyPublicDir: false },
  test: { root: import.meta.dirname, include: ["test/**/*.test.ts"] },
});
