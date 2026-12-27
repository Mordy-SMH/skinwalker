# Skinwalker app

The main agent as a Windows app: a 3D character you chat with. They can talk, show moods and remember things. **They can't control your PC**: the app has no code that lets them open, run, read or change anything on it.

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
                                       └── memory: files the app keeps
```

| Part | Where | Rule it keeps |
| --- | --- | --- |
| Assistant | `src/core/assistant.ts` | Knows no model, character or Windows detail |
| Brain | `src/core/brain.ts`, `src/main/codex.ts` | Returns text and asks for tools. Another model means another class with the same three methods |
| Memory | `src/core/memory.ts` | Owned by the app, so it outlives the brain |
| Page | `src/page` | Shows the character. It can't run commands |

A `Toolbox` (`src/core/tools.ts`) is a set of tools the brain may ask for. The memory is the only one. Don't add one that reaches the PC unless the user asked for that exact ability.

### Why Codex can't run commands

Codex is a coding agent, so it normally gives its model a shell and file editing. The app starts it in a mode that removes them (`isolatedDynamicTools`) and refuses to continue if Codex doesn't confirm that. The mode is experimental, so the Codex version is pinned, and `test/codex.test.ts` checks what the model is offered and what happens when it asks for a shell anyway. **Run the tests before changing the Codex version.**

Only a ChatGPT sign-in works. API keys on the PC are ignored, so nothing is billed to one.

## Your data

**Skinwalker > Open data folder** shows everything the app keeps: chats and remembered facts for each character, and Codex's folder. The ChatGPT sign-in goes in the Windows credential store when Codex can use it, and otherwise in that folder as plain text.

An optional `settings.json` there can set `character`, `charactersFolder`, `model` and `effort`. Leave `model` out to use your plan's default.

## Characters

Switch in the **Character** menu. Besides the renderer's files, a pack can hold `persona.md`, which says who the character is and how they talk. The names under `expressions` in `profile.json` become the moods they can show.

## Check changes

```sh
npm run check
npm test
```
