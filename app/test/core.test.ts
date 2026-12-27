import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { Assistant } from "../src/core/assistant.ts";
import type { Brain, Session } from "../src/core/brain.ts";
import { Memory } from "../src/core/memory.ts";
import { MoodReader, type Piece } from "../src/core/moods.ts";
import { Speech } from "../src/page/speech.ts";

const folders: string[] = [];
afterEach(() => folders.splice(0).forEach((folder) => rmSync(folder, { recursive: true })));
function temporary(): string {
  const folder = mkdtempSync(join(tmpdir(), "skinwalker-"));
  folders.push(folder);
  return folder;
}

describe("moods", () => {
  function read(...chunks: string[]) {
    const pieces: Piece[] = [];
    const reader = new MoodReader(["happy", "sad"], (piece) => pieces.push(piece));
    for (const chunk of chunks) reader.push(chunk);
    reader.end();
    const text = pieces.flatMap((piece) => (piece.type === "text" ? piece.text : [])).join("");
    return { text, moods: pieces.flatMap((piece) => (piece.type === "mood" ? piece.mood : [])) };
  }

  test("finds tags split across chunks", () => {
    expect(read("[ha", "ppy] Hi. [", "sad] Bye.")).toEqual({ text: "Hi. Bye.", moods: ["happy", "sad"] });
  });

  test("keeps the only space between two sentences", () => {
    expect(read("Hi.[sad] Bye.").text).toBe("Hi. Bye.");
  });

  test("leaves other brackets alone", () => {
    expect(read("a[0] and [hap", " and [x").text).toBe("a[0] and [hap and [x");
  });
});

test("speech changes mood at the right word", () => {
  const log: string[] = [];
  const speech = new Speech({ text: (more) => log.push(more), mood: (name) => log.push(`<${name}>`), mouth: () => {} });
  speech.add({ type: "text", text: "Hello. " });
  speech.add({ type: "mood", mood: "sad" });
  speech.add({ type: "text", text: "Bye." });
  for (let i = 0; i < 60; i++) speech.update(1 / 60);
  expect(log.join("")).toBe("Hello. <sad>Bye.");
  expect(speech.talking).toBe(false);
});

describe("memory", () => {
  test("facts and chat survive a restart", async () => {
    const folder = temporary();
    const before = new Memory(folder);
    await before.call("remember", { fact: "Likes tea" });
    await before.call("remember", { fact: "Hates mornings" });
    await before.call("forget", { fact: "Likes tea" });
    before.add({ from: "user", text: "one" });
    before.add({ from: "character", text: "two" });
    const after = new Memory(folder);
    expect(after.facts).toEqual(["Hates mornings"]);
    expect(after.recent(100)).toHaveLength(2);
    expect(after.recent(4)).toEqual([{ from: "character", text: "two" }]);
  });
});

describe("assistant", () => {
  function setUp(script: (session: Session, say: (text: string) => void) => Promise<void> | void) {
    let session: Session;
    const begin = vi.fn(async (given: Session) => void (session = given));
    const brain: Brain = { begin, reply: async (_, say) => script(session, say), stop: async () => {} };
    const memory = new Memory(temporary());
    const character = { name: "Pip", persona: "A small robot.", moods: ["neutral", "happy"] };
    return { memory, begin, assistant: new Assistant(brain, memory, character) };
  }

  test("strips moods from what it keeps", async () => {
    const { assistant, memory } = setUp((_, say) => say("[happy] Hi!"));
    const pieces: Piece[] = [];
    await assistant.say("hello", (piece) => pieces.push(piece));
    expect(pieces[0]).toEqual({ type: "mood", mood: "happy" });
    expect(memory.recent(100)).toEqual([
      { from: "user", text: "hello" },
      { from: "character", text: "Hi!" },
    ]);
  });

  test("starts over from memory after a failure", async () => {
    let broken = true;
    const { assistant, begin } = setUp(() => {
      if (broken) throw new Error("Lost it.");
    });
    await expect(assistant.say("one", () => {})).rejects.toThrow("Lost it.");
    broken = false;
    await assistant.say("two", () => {});
    await assistant.say("three", () => {});
    expect(begin).toHaveBeenCalledTimes(2);
    expect(begin.mock.calls[1]![0].history).toEqual([{ from: "user", text: "one" }]);
  });

  test("the only tools are for memory", async () => {
    const { assistant, begin } = setUp(() => {});
    await assistant.say("hi", () => {});
    expect(begin.mock.calls[0]![0].tools.map((tool) => tool.name)).toEqual(["remember", "forget"]);
  });

  test("a refresh keeps the chat", async () => {
    const { assistant, begin } = setUp((_, say) => say("Hi."));
    await assistant.say("one", () => {});
    assistant.refresh();
    await assistant.say("two", () => {});
    expect(begin.mock.calls[1]![0].history.map((message) => message.text)).toEqual(["one", "Hi."]);
  });

  test("an unknown tool is refused", async () => {
    const { assistant } = setUp(async (session) => {
      expect((await session.callTool("exec_command", {})).ok).toBe(false);
    });
    await assistant.say("hi", () => {});
  });
});
