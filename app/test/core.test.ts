import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { Assistant } from "../src/core/assistant.ts";
import type { Brain, Session } from "../src/core/brain.ts";
import { readCommands, type Command } from "../src/core/commands.ts";
import { CommandGate } from "../src/core/gate.ts";
import { Memory } from "../src/core/memory.ts";
import { MoodReader, type Piece } from "../src/core/moods.ts";
import { Speech } from "../src/page/speech.ts";

const defaults = readFileSync(join(import.meta.dirname, "../commands.default.json"), "utf8");
const list = (...commands: object[]) => JSON.stringify({ commands });
const base = { name: "go", description: "Go.", approval: "run" };

const folders: string[] = [];
afterEach(() => folders.splice(0).forEach((folder) => rmSync(folder, { recursive: true })));
function temporary(): string {
  const folder = mkdtempSync(join(tmpdir(), "skinwalker-"));
  folders.push(folder);
  return folder;
}

describe("command list", () => {
  test("the default list is valid", () => {
    expect(readCommands(defaults).map((command) => command.name)).toContain("open_app");
  });

  test.each([
    ["a missing approval", { ...base, approval: undefined, open: "calculator:" }],
    ["an unknown approval", { ...base, approval: "yes", open: "calculator:" }],
    ["a misspelled setting", { ...base, aproval: "ask", open: "calculator:" }],
    ["nothing to do", base],
    ["two things to do", { ...base, open: "calculator:", run: ["/bin/true"] }],
    ["a program without its full path", { ...base, run: ["powershell.exe"] }],
    ["a program picked by a number", { ...base, values: { n: { min: 1, max: 2 } }, run: ["{n}"] }],
    ["a program path with a hole in it", { ...base, values: { u: { type: "url" } }, run: ["/bin/{u}"] }],
    ["a value that isn't described", { ...base, run: ["/bin/true", "{what}"] }],
    ["free text", { ...base, values: { t: { type: "text" } }, run: ["/bin/true", "{t}"] }],
  ])("refuses %s", (_, command) => {
    expect(() => readCommands(list(command))).toThrow();
  });

  test("refuses the same name twice", () => {
    expect(() => readCommands(list({ ...base, open: "calc:" }, { ...base, open: "note:" }))).toThrow("listed twice");
  });
});

describe("command gate", () => {
  function gate(commands: Command[], answer = true) {
    const options = {
      ask: vi.fn(async () => answer),
      carryOut: vi.fn(async () => {}),
      record: vi.fn(),
    };
    return { gate: new CommandGate(commands, options), ...options };
  }

  test("runs an approved command without asking", async () => {
    const { gate: g, ask, carryOut } = gate(readCommands(defaults));
    expect((await g.call("open_app", { app: "spotify" })).ok).toBe(true);
    expect(carryOut).toHaveBeenCalledWith({ open: "spotify:" });
    expect(ask).not.toHaveBeenCalled();
  });

  test("asks first when the list says so, and takes no for an answer", async () => {
    const { gate: g, ask, carryOut, record } = gate(readCommands(defaults), false);
    expect((await g.call("open_website", { address: "https://example.com" })).ok).toBe(false);
    expect(ask).toHaveBeenCalled();
    expect(carryOut).not.toHaveBeenCalled();
    expect(record.mock.calls[0]![0]).toMatchObject({ outcome: "declined" });
  });

  test.each([
    ["an unlisted command", "format_disk", {}],
    ["an unlisted app", "open_app", { app: "regedit" }],
    ["a built-in property name", "open_app", { app: "constructor" }],
    ["a missing value", "open_app", {}],
    ["an extra value", "open_app", { app: "notepad", args: "/x" }],
    ["a file address", "open_website", { address: "file:///C:/secret.txt" }],
    ["an insecure address", "open_website", { address: "http://example.com" }],
    ["code in place of a key", "media_key", { key: "173); Remove-Item C:\\" }],
  ])("refuses and logs %s", async (_, name, args) => {
    const { gate: g, ask, carryOut, record } = gate(readCommands(defaults));
    expect((await g.call(name, args as Record<string, unknown>)).ok).toBe(false);
    expect(ask).not.toHaveBeenCalled();
    expect(carryOut).not.toHaveBeenCalled();
    expect(record.mock.calls[0]![0]).toMatchObject({ name, args, outcome: "refused" });
  });

  test("numbers stay inside their range", async () => {
    const { gate: g, carryOut } = gate(
      readCommands(list({ ...base, values: { n: { min: 1, max: 3 } }, run: ["/bin/echo", "{n}"] })),
    );
    for (const n of [0, 4, 1.5, "2", null]) expect((await g.call("go", { n })).ok).toBe(false);
    expect((await g.call("go", { n: 2 })).ok).toBe(true);
    expect(carryOut).toHaveBeenCalledExactlyOnceWith({ run: ["/bin/echo", "2"] });
  });
});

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
    return { memory, begin, assistant: new Assistant(brain, memory, character, []) };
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

  test("an unknown tool is refused", async () => {
    const { assistant } = setUp(async (session) => {
      expect((await session.callTool("exec_command", {})).ok).toBe(false);
    });
    await assistant.say("hi", () => {});
  });
});
