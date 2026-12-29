import { resolve } from "node:path";
import { defineConfig } from "electron-vite";

const at = (path: string) => resolve(import.meta.dirname, path);

export default defineConfig({
  main: { build: { outDir: "dist/main", lib: { entry: [at("src/main/index.ts"), at("src/main/listen.ts")] } } },
  preload: {
    build: {
      outDir: "dist/preload",
      lib: { entry: [at("src/preload/index.ts"), at("src/preload/desktop.ts")], formats: ["cjs"] },
      rollupOptions: { output: { entryFileNames: "[name].cjs" } },
    },
  },
  renderer: {
    root: at("src/page"),
    // The character renderer lives next door and must share this app's libraries.
    resolve: { dedupe: ["three", "@pixiv/three-vrm", "@pixiv/three-vrm-animation"] },
    build: { outDir: at("dist/page"), rollupOptions: { input: { index: at("src/page/index.html"), desktop: at("src/page/desktop.html") } } },
  },
});
