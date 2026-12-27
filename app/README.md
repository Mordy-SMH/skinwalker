# Skinwalker app

The main agent as a Windows app: a 3D character you chat with, who can use the commands you approve and nothing else.

> **Not yet run on a real Windows PC or with a real ChatGPT account.** It has been tested on Linux with a fake model.

## Start it

You need [Node 22.12 or newer](https://nodejs.org) and a ChatGPT plan that includes Codex.

1. Put a character pack in `characters/<name>/` at the top of this repository. See the [renderer's README](../character-renderer/README.md#add-a-character) for how to make one.
2. In this folder, run:

   ```sh
   npm install
   npm start
   ```

3. Choose **Sign in with ChatGPT** and finish in your browser.

## How it fits together

```
page (3D body, chat) ── main process ──┬── brain: ChatGPT through Codex, a separate program
                                       ├── memory: files on your PC
                                       └── command gate ── your PC
```

| Part | Where | Rule it keeps |
| --- | --- | --- |
| Assistant | `src/core/assistant.ts` | Knows no model, character or Windows detail |
| Brain | `src/core/brain.ts`, `src/main/codex.ts` | Returns text and asks for tools. Another model means another class with the same three methods |
| Command gate | `src/core/gate.ts`, `src/core/commands.ts` | The only way to the PC. Checks every request against `commands.json` |
| Memory | `src/core/memory.ts` | Owned by the app, so it outlives the brain |
| Page | `src/page` | Shows the character. It can't run commands |

A `Toolbox` (`src/core/tools.ts`) is a set of tools the brain may ask for. The gate and the memory are toolboxes, and sub-agents can be added as another one.

### Why Codex can't run commands

Codex is a coding agent, so it normally gives its model a shell and file editing. The app starts it in a mode that removes them (`isolatedDynamicTools`) and refuses to continue if Codex doesn't confirm that. The mode is experimental, so the Codex version is pinned, and `test/codex.test.ts` checks what the model is offered and what happens when it asks for a shell anyway. **Run the tests before changing the Codex version.**

Only a ChatGPT sign-in works. API keys on the PC are ignored, so nothing is billed to one.

## Approved commands

**Skinwalker > Edit approved commands** opens your list. Restart the app after changing it. A mistake anywhere in the file switches off every command until it is fixed.

```json
{
  "name": "open_app",
  "description": "Open an app on the PC.",
  "approval": "run",
  "values": { "app": { "choices": { "notepad": "C:\\Windows\\System32\\notepad.exe", "spotify": "spotify:" } } },
  "open": "{app}"
}
```

| Setting | Meaning |
| --- | --- |
| `approval` | `run` does it straight away. `ask` shows you a prompt every time. |
| `values` | What may be filled in: `choices`, a whole number with `min` and `max`, or `{ "type": "url" }` for any https address. Free text is not possible. |
| `open` | For anything with a window: a full path, an app link or a web address. |
| `run` | For background programs: a list with the program's full path, then its arguments. No shell is involved. |

Be careful with `url`: an address can carry information out, so keep it on `ask`.

Every request, including refused ones, is written to `commands-log.jsonl`.

## Your data

**Skinwalker > Open data folder** shows everything the app keeps: your command list and log, chats and remembered facts for each character, and Codex's folder. The ChatGPT sign-in goes in the Windows credential store when Codex can use it, and otherwise in that folder as plain text.

An optional `settings.json` there can set `character`, `charactersFolder`, `model` and `effort`. Leave `model` out to use your plan's default.

## Characters

Switch in the **Character** menu. Besides the renderer's files, a pack can hold `persona.md`, which says who the character is and how they talk. The names under `expressions` in `profile.json` become the moods they can show.

## Check changes

```sh
npm run check
npm test
```
