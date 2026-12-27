# Character renderer

Draws a rigged Blender character in the browser with its own toon shaders, and lets Skinwalker act as them: expressions, speech, eye contact, touch and animation. It is a plain TypeScript class on top of three.js, so any interface can host it.

```ts
import { CharacterView } from "@skinwalker/character-renderer";

const view = new CharacterView(element);
await view.load("/characters/name/"); // call again to switch character

view.setExpression("happy", 0.8);
view.lookAt("pointer"); // or "camera", "ahead", or a point
view.setVoice(audioNode); // the mouth follows the sound
await view.play("wave", { loop: false });
view.on("touch", ({ region }) => console.log(region));
```

## How the shaders carry over

glTF has no place for Blender's node graphs, which is why toon characters usually get baked. Here nothing is baked:

1. `tools/export_character.py` writes each material's node graph to `character.json` as data, next to the model and the original textures.
2. `src/graph/compile.ts` turns each graph into GLSL when the character loads, using the lighting formulas EEVEE uses.

Colors, ramps, matcaps, rim light and face shadows therefore respond to light and movement as they do in Blender. A node with no GLSL version is named in the browser console and drawn black. To support one, add a case to `compile.ts`.

Not carried over: lights other than suns, cast shadows, and procedural textures such as noise.

## Try it

You need Node 22 and either Blender 4.2 or newer, or Python with `pip install bpy`.

```sh
npm install
python tools/make_test_character.py ../characters/pip
npm run dev
```

Pip is a small robot made by that script for testing.

## Add a character

```sh
blender -b character.blend --python tools/export_character.py -- --out ../characters/name
```

Restart `npm run dev` and pick them from the list. To keep packs elsewhere, set the `CHARACTERS` environment variable to that folder.

**Never commit a pack.** This repository is public, and the root `.gitignore` excludes everything in `/characters/`.

The first export writes a blank `profile.json` that lists the character's shape keys. Fill it in to say what they mean. Later exports leave it alone.

| Field | What it does |
| --- | --- |
| `expressions` | A name for each mix of shape keys. Use `{ "morphs": {…}, "blink": false }` when the eyes are already closed. |
| `visemes` | Mouth shapes for `aa`, `ih`, `ou`, `ee` and `oh`. |
| `mouthMorphs` | Prefixes of shape keys that ease off during speech. |
| `blink` | Shape keys that close the eyes. |
| `gaze` | Head and eye bones, and how many degrees each may turn. |
| `regions` | Touch areas, each a list of bones. Child bones are included. |
| `props` | Meshes to show and hide together. |
| `pose` | Turns in degrees applied to the default pose. |
| `breath` | Bones that sway slightly, and by how many degrees. |
| `clips` | Extra animation files, such as `animations/idle.glb`. |

## Add animations

Animate the character's own rig in Blender. Each action becomes one animation, under the action's name. Then either export the whole character again, or export only the animations:

```sh
blender -b animated.blend --python tools/export_character.py -- --out ../characters/name --clips-only
```

That writes `animations/animated.glb`. Add the path to `clips` in `profile.json`. IK and constraints are baked into the bones, so the controls can be used freely. Expressions, blinking and gaze play on top, so body animations don't need them.

## Check changes

```sh
npm run check
npm test
```
