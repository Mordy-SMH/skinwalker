import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { Assistant } from "../src/core/assistant.ts";
import type { Brain, Session } from "../src/core/brain.ts";
import { Memory } from "../src/core/memory.ts";
import { CueReader, type Piece } from "../src/core/cues.ts";
import { readAnimations, requestMoment, type Animations } from "../src/core/animations.ts";
import { Body, type Activity } from "../src/page/body.ts";
import { Speech } from "../src/page/speech.ts";

const folders: string[] = [];
afterEach(() => folders.splice(0).forEach((folder) => rmSync(folder, { recursive: true })));
function temporary(): string {
  const folder = mkdtempSync(join(tmpdir(), "skinwalker-"));
  folders.push(folder);
  return folder;
}

describe("cues", () => {
  function read(...chunks: string[]) {
    const pieces: Piece[] = [];
    const reader = new CueReader(["happy", "sad"], ["nod", "sad"], (piece) => pieces.push(piece));
    for (const chunk of chunks) reader.push(chunk);
    reader.end();
    const text = pieces.flatMap((piece) => (piece.type === "text" ? piece.text : [])).join("");
    return {
      text,
      moods: pieces.flatMap((piece) => (piece.type === "mood" ? piece.mood : [])),
      gestures: pieces.flatMap((piece) => (piece.type === "gesture" ? piece.gesture : [])),
    };
  }

  test("finds tags split across chunks", () => {
    expect(read("[ha", "ppy] Hi. [", "sad] Bye.")).toEqual({ text: "Hi. Bye.", moods: ["happy", "sad"], gestures: [] });
  });

  test("tells a gesture from a mood of the same name", () => {
    expect(read("[sad] Oh. [do s", "ad] No. [do wave] [Do Nod]")).toEqual({
      text: "Oh. No. [do wave] ",
      moods: ["sad"],
      gestures: ["sad", "nod"],
    });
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
  const speech = new Speech({ text: (more) => log.push(more), mood: (name) => log.push(`<${name}>`), gesture: (name) => log.push(`*${name}*`), mouth: () => {} });
  speech.add({ type: "text", text: "Hello. " });
  speech.add({ type: "mood", mood: "sad" });
  speech.add({ type: "gesture", gesture: "nod" });
  speech.add({ type: "text", text: "Bye." });
  for (let i = 0; i < 60; i++) speech.update(1 / 60);
  expect(log.join("")).toBe("Hello. <sad>*nod*Bye.");
  expect(speech.talking).toBe(false);
});

describe("body", () => {
  function setUp(clips: string[], animations: Partial<Animations>, random = () => 0) {
    const log: string[] = [];
    const ends: (() => void)[] = [];
    const mover = {
      clips,
      play: (name: string, { loop }: { loop: boolean }) => {
        log.push(loop ? `${name}...` : name);
        return loop ? Promise.resolve() : new Promise<void>((resolve) => ends.push(resolve));
      },
      stop: () => log.push("(rest)"),
    };
    const body = new Body(mover, { states: {}, moments: {}, gestures: {}, ...animations }, random);
    const go = (activity: Activity, seconds = 0.1) => body.update(activity, seconds);
    return { body, log, go, finish: async (which = -1) => (ends.at(which)!(), await Promise.resolve()) };
  }
  const states = { idle: ["stand"], quiet: ["doze"], thinking: ["ponder"], talking: ["chat"] };

  test("loops follow the state, and a state without one looks idle", () => {
    const { log, go } = setUp(["stand", "doze", "ponder", "chat"], { states });
    for (const activity of ["idle", "idle", "typing", "thinking", "talking", "talking", "idle"] as const) go(activity);
    go("idle", 200);
    go("thinking");
    expect(log).toEqual(["stand...", "ponder...", "chat...", "stand...", "doze...", "ponder..."]);
  });

  test("a moment plays once, then the right loop follows", async () => {
    const { body, log, go, finish } = setUp(["stand", "chat", "nod", "wave"], {
      states,
      moments: { message_sent: ["nod"], touched: ["wave"] },
    });
    go("talking");
    body.moment("message_sent");
    body.moment("message_sent");
    go("idle");
    body.moment("touched", "head");
    expect(log).toEqual(["chat...", "nod", "wave"]);
    await finish(0);
    go("idle");
    expect(log).toHaveLength(3);
    await finish();
    go("idle");
    expect(log.at(-1)).toBe("stand...");
  });

  test("a touch can depend on where it was", () => {
    const { body, log } = setUp(["a", "b"], { moments: { touched: ["a"], "touched:head": ["b"] } });
    body.moment("touched", "head");
    body.moment("touched", "torso");
    expect(log).toEqual(["b", "a"]);
  });

  test("picks among several, never the same twice in a row", async () => {
    const { body, log, finish } = setUp(["a", "b"], { gestures: { hi: ["a", "missing", "b"] } });
    for (let i = 0; i < 3; i++) {
      body.gesture("hi");
      await finish();
    }
    expect(log).toEqual(["a", "b", "a"]);
  });

  test("null leaves the body as it is", () => {
    const { body, log } = setUp(["a"], { moments: { opened: ["a", null] } }, () => 0.9);
    body.moment("opened");
    expect(log).toEqual([]);
  });

  test("a trigger without animations does nothing", () => {
    const { body, log, go } = setUp(["wave"], {});
    go("talking");
    body.moment("opened");
    body.gesture("wave");
    go("idle", 500);
    expect(log).toEqual([]);
  });

  test("moments work without any loops", async () => {
    const { body, log, go, finish } = setUp(["wave"], { moments: { opened: ["wave"] } });
    body.moment("opened");
    await finish();
    go("idle");
    go("idle");
    expect(log).toEqual(["wave", "(rest)"]);
  });
});

describe("animations in a profile", () => {
  test("a single name and a list both work", () => {
    const written = { states: { idle: "stand" }, moments: { "touched:head": ["a", null] }, gestures: { nod: "nod" } };
    expect(readAnimations(written, ["head"])).toEqual({
      animations: { states: { idle: ["stand"] }, moments: { "touched:head": ["a", null] }, gestures: { nod: ["nod"] } },
      problems: [],
    });
  });

  test("none at all is fine", () => {
    expect(readAnimations(undefined).problems).toEqual([]);
  });

  test("mistakes are left out and reported", () => {
    const written = { states: { idel: "a", idle: 3 }, moments: { "touched:hed": "a" }, gestures: { "a] b": "a" }, moment: {} };
    const { animations, problems } = readAnimations(written, ["head"]);
    expect(animations).toEqual({ states: {}, moments: {}, gestures: {} });
    expect(problems).toHaveLength(5);
    for (const wrong of [null, "wave", ["wave"], { states: [] }]) expect(readAnimations(wrong).problems).toHaveLength(1);
  });
});

test("changes to the command requests become moments", () => {
  const command = { name: "a", description: "", action: { open: "https://example.com" } };
  const lists = (approved: number, ...ids: string[]) => ({
    approved: Array.from({ length: approved }, () => command),
    requests: ids.map((id) => ({ ...command, id, why: "" })),
  });
  expect(requestMoment(lists(0), lists(0, "1"))).toBe("request_waiting");
  expect(requestMoment(lists(0, "1"), lists(1))).toBe("request_approved");
  expect(requestMoment(lists(1, "1"), lists(1))).toBe("request_declined");
  expect(requestMoment(lists(1, "1"), lists(0, "1"))).toBe(null);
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
    const character = { name: "Pip", persona: "A small robot.", moods: ["neutral", "happy"], gestures: ["nod"] };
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

  test("is told about gestures only when the body has some", async () => {
    const { assistant, begin } = setUp(() => {});
    await assistant.say("hi", () => {});
    expect(begin.mock.calls[0]![0].instructions).toContain("[do nod]");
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
