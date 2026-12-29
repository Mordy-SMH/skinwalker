import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { Assistant } from "../src/core/assistant.ts";
import type { Brain, Session } from "../src/core/brain.ts";
import type { Thinking } from "../src/core/thinking.ts";
import { Chats } from "../src/core/chats.ts";
import { Memory } from "../src/core/memory.ts";
import { readPictures } from "../src/core/pictures.ts";
import { mend } from "../src/core/markdown.ts";
import { Narrator, type Part, type Sound } from "../src/core/narrator.ts";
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

describe("speech", () => {
  function setUp() {
    const log: string[] = [];
    const page = { hidden: false };
    const heard = { progress: 0, end: () => {} };
    const speech = new Speech(
      {
        text: (more) => log.push(more),
        mood: (name) => log.push(`<${name}>`),
        gesture: (name) => log.push(`*${name}*`),
        mouth: () => {},
        play(_, ended) {
          log.push("(sound)");
          Object.assign(heard, { progress: 0, end: ended });
          return { progress: () => heard.progress, stop: () => log.push("(cut)") };
        },
      },
      () => page.hidden,
    );
    const pieces: Piece[] = [
      { type: "text", text: "Hello. " },
      { type: "mood", mood: "sad" },
      { type: "gesture", gesture: "nod" },
      { type: "text", text: "Bye." },
    ];
    const spoken: Part = { type: "spoken", pieces, sound: { rate: 1, samples: new ArrayBuffer(0) } };
    const said = () => log.splice(0).join("");
    return { speech, page, heard, pieces, spoken, said };
  }

  test("shows code at once, and only after the words before it", () => {
    const { speech, said } = setUp();
    speech.add({ type: "text", text: "Hello. " });
    speech.add({ type: "text", text: "x".repeat(500), quiet: true });
    speech.update(0.05);
    expect(said()).toBe("He");
    speech.update(0.2);
    expect(said()).toBe(`llo. ${"x".repeat(500)}`);
    expect(speech.talking).toBe(false);
  });

  test("changes mood at the right word", () => {
    const { speech, pieces, said } = setUp();
    pieces.forEach((piece) => speech.add(piece));
    for (let i = 0; i < 60; i++) speech.update(1 / 60);
    expect(said()).toBe("Hello. <sad>*nod*Bye.");
    expect(speech.talking).toBe(false);
  });

  test("keeps pace with the sound", () => {
    const { speech, heard, spoken, said } = setUp();
    speech.add(spoken);
    speech.add({ type: "text", text: " Oh." });
    heard.progress = 0.5;
    speech.update(1);
    expect(said()).toBe("(sound)Hello");
    heard.progress = 0.8;
    speech.update(1);
    expect(said()).toBe(". <sad>*nod*B");
    heard.end();
    expect(said()).toBe("ye.");
    speech.update(1);
    expect(said()).toBe(" Oh.");
    expect(speech.talking).toBe(false);
  });

  test("goes on while the page is hidden", () => {
    const { speech, page, heard, spoken, said } = setUp();
    page.hidden = true;
    speech.add({ type: "text", text: "Oh. " });
    speech.add(spoken);
    speech.add(spoken);
    expect(said()).toBe("Oh. (sound)");
    heard.end();
    expect(said()).toBe("Hello. <sad>Bye.(sound)");
  });

  test("can be cut short", () => {
    const { speech, heard, spoken, said } = setUp();
    speech.add(spoken);
    speech.add(spoken);
    heard.progress = 0.5;
    speech.update(1);
    speech.finish();
    expect(said()).toBe("(sound)Hello(cut). <sad>Bye.Hello. <sad>Bye.");
    expect(speech.talking).toBe(false);
  });
});

describe("narrator", () => {
  function setUp(speak = async (_: string): Promise<Sound | null> => ({ rate: 1, samples: new ArrayBuffer(0) })) {
    const asked: string[] = [];
    const shown: string[] = [];
    const one = (piece: Piece) => (piece.type === "text" ? piece.text : piece.type === "mood" ? `<${piece.mood}>` : `*${piece.gesture}*`);
    const narrator = new Narrator(
      (words) => (asked.push(words), speak(words)),
      (part) => shown.push(part.type === "spoken" ? `(${part.pieces.map(one).join("")})` : one(part)),
    );
    const say = (...texts: string[]) => texts.forEach((text) => narrator.add({ type: "text", text }));
    return { narrator, say, asked, shown };
  }

  test("speaks a line as soon as it is complete, and keeps the cues in it", async () => {
    const { narrator, say, asked, shown } = setUp();
    narrator.add({ type: "mood", mood: "sleepy" });
    say("Ugh. Fi", "ne, I will ");
    narrator.add({ type: "gesture", gesture: "sigh" });
    say("do it now. And th");
    await vi.waitFor(() => expect(shown).toEqual(["(<sleepy>Ugh. Fine, I will *sigh*do it now. )"]));
    say("en?");
    await narrator.end();
    expect(asked).toEqual(["Ugh. Fine, I will [sigh] do it now.", "And then?"]);
    expect(shown[1]).toBe("(And then?)");
  });

  test("leaves out what can't be said", async () => {
    const { narrator, say, asked, shown } = setUp();
    say("**Look** at [this](https://a.b/c) or https://a.b/c [B EY1 S] 🦈\n", "🦈 …");
    await narrator.end();
    expect(asked).toEqual(["Look at this or link B EY1 S"]);
    expect(shown[1]).toBe("🦈 …");
  });

  test("says only the name of a linked file", async () => {
    const { narrator, say, asked } = setUp();
    say("Here is [a1/src/big_game.py](task:a1/src/big%20game.py) and [the files](task:a1/my files (1)).");
    await narrator.end();
    expect(asked).toEqual(["Here is big game.py and the files."]);
  });

  test("says only the plain sentences", async () => {
    const { narrator, say, asked, shown } = setUp();
    const reply =
      "Like so:\n\n```py\nprint(1). # Not a line to say.\n\n```\nNow **a_b** costs 2 * 3:\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n" +
      "\\[ x^2 \\]\n---\n# Title\nTo buy:\n- eggs\n- [ ] milk. And more.\n  1. nested\n\n  still milk\n> quoted\n\nThen:\n1. one\n2) two\n\n* * *\n*Wow*, it's `done`, ```really``` done.\n~~~\nnever closed";
    // Any split of the stream gives the same.
    say(...reply.match(/[\s\S]{1,3}/g)!);
    await narrator.end();
    expect(asked).toEqual(["Like so:", "Now a b costs 2 times 3:", "To buy:", "Then:", "Wow, it's done, really done."]);
    expect(shown.join("").replace(/[()]/g, "")).toBe(reply.replace(/[()]/g, ""));
  });

  test("shows a line that couldn't be spoken, in its place", async () => {
    const { narrator, say, shown } = setUp(async (words) => (words.startsWith("The first") ? null : { rate: 1, samples: new ArrayBuffer(0) }));
    say("The first line is this one. The second line is this one.");
    await narrator.end();
    expect(shown).toEqual(["The first line is this one. ", "(The second line is this one.)"]);
  });

  test("doesn't wait for the voice once it is hushed", async () => {
    const { narrator, say, asked, shown } = setUp(() => new Promise(() => {}));
    say("The first line is this one. The second line is this one.");
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    narrator.hush();
    await narrator.end();
    expect(asked).toHaveLength(1);
    expect(shown.join("")).toBe("The first line is this one. The second line is this one.");
  });
});

describe("markdown that is still being written", () => {
  test.each([
    ["a **bold", "a **bold**"],
    ["a **bold ", "a **bold**"],
    ["a **bold*", "a **bold**"],
    ["a **", "a "],
    ["**a *b", "**a *b***"],
    ["**a** b", "**a** b"],
    ["2 * 3 and 2*3", "2 * 3 and 2*3"],
    ["run `npm **i", "run `npm **i`"],
    ["see [this](https://a.b", "see this"],
    ["see [this](https://a.b)", "see [this](https://a.b)"],
    ["see [this](task:a1/my ga", "see this"],
    ["Eggs:\n-", "Eggs:\n"],
    ["Eggs:\n- a", "Eggs:\n- a"],
    ["Eggs:\n1.", "Eggs:\n"],
    ["So:\n\n``", "So:\n\n"],
    ["```js\na **b", "```js\na **b"],
    ["```js\na\n``", "```js\na\n"],
    ["```js\na\n```\n**b", "```js\na\n```\n**b**"],
    ["So:\n\n| a | b |\n|--", "So:\n\n"],
    ["| a | b |\n|---|---|\n| 1", ""],
    ["| a | b |\n|---|---|\n| 1 | 2 |\n\n", "| a | b |\n|---|---|\n| 1 | 2 |\n\n"],
    ["| a | b |\n|---|---|\n| 1 | 2 |\n| 3", "| a | b |\n|---|---|\n| 1 | 2 |\n"],
    ["so \\(x^", "so "],
    ["so \\(x\\) is", "so \\(x\\) is"],
    ["So:\n\n\\[\nx^", "So:\n"],
  ])("%j looks like %j", (text, mended) => expect(mend(text)).toBe(mended));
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
  test("facts survive a restart", async () => {
    const folder = temporary();
    const before = new Memory(folder);
    await before.call("remember", { fact: "Likes tea" });
    await before.call("remember", { fact: "Hates mornings" });
    await before.call("forget", { fact: "Likes tea" });
    expect(new Memory(folder).facts).toEqual(["Hates mornings"]);
  });
});

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);

describe("chats", () => {
  const user = (text: string) => ({ from: "user" as const, text });
  const titles = (chats: Chats) => chats.list().all.map((chat) => chat.title);

  test("the one chat from before is still there and open", () => {
    const folder = temporary();
    writeFileSync(join(folder, "chat.jsonl"), `${JSON.stringify(user("old times"))}\n{"from":"us`);
    for (const chats of [new Chats(folder), new Chats(folder)]) {
      expect(titles(chats)).toEqual(["old times"]);
      expect(chats.open.recent(100)).toEqual([user("old times")]);
    }
    expect(existsSync(join(folder, "chat.jsonl"))).toBe(false);
  });

  test("chats, their names and the open one survive a restart", () => {
    const folder = temporary();
    const before = new Chats(folder);
    before.open.add(user("one"));
    before.open.add({ from: "character", text: "two" });
    const first = before.open.id;
    before.rename(first, "  Numbers\n");
    before.start();
    before.open.add(user("other"));
    before.switchTo(first);
    const after = new Chats(folder);
    expect(after.open.id).toBe(first);
    expect(after.open.recent(100)).toHaveLength(2);
    expect(after.open.recent(4)).toEqual([{ from: "character", text: "two" }]);
    expect(titles(after).sort()).toEqual(["Numbers", "other"]);
  });

  test("a chat nothing was said in leaves nothing behind", () => {
    const folder = temporary();
    const chats = new Chats(folder);
    chats.open.add(user("one"));
    chats.start();
    const { id } = chats.open;
    chats.start();
    expect(chats.open.id).toBe(id);
    expect(titles(chats)).toEqual(["one"]);
    expect(readdirSync(join(folder, "chats"))).toHaveLength(1);
  });

  test("deleting removes the file and opens another", () => {
    const folder = temporary();
    const chats = new Chats(folder);
    chats.open.add(user("one"));
    const first = chats.open.id;
    chats.start();
    chats.open.add(user("two"));
    chats.remove(chats.open.id);
    expect(chats.open.id).toBe(first);
    chats.remove(first);
    expect(chats.open.empty).toBe(true);
    expect(chats.list().all).toEqual([]);
    expect(readdirSync(join(folder, "chats"))).toEqual([]);
  });

  test("pictures stay with their chat, and go when it is deleted", () => {
    const folder = temporary();
    const chats = new Chats(folder);
    const pictures = chats.open.keep([PNG, JPEG]);
    chats.open.add({ from: "user", text: "", pictures });
    expect(pictures.map((address) => address.split(".")[1])).toEqual(["png", "jpg"]);
    const after = new Chats(folder);
    expect(after.open.recent(100)).toEqual([{ from: "user", text: "", pictures }]);
    expect(titles(after)).toEqual(["Picture"]);
    expect(readFileSync(join(after.folder, pictures[0]!))).toEqual(Buffer.from(PNG));
    after.remove(after.open.id);
    expect(readdirSync(join(folder, "chats"))).toEqual([]);
  });

  test("an address that leads elsewhere is ignored", () => {
    const folder = temporary();
    const chats = new Chats(folder);
    chats.open.add({ from: "user", text: "hi", pictures: ["../facts.json", "a/../../b.png", "a/b.png"] });
    expect(new Chats(folder).open.recent(100)).toEqual([{ from: "user", text: "hi", pictures: ["a/b.png"] }]);
  });

  test("only real pictures are taken", () => {
    expect(readPictures([PNG, JPEG])).toHaveLength(2);
    expect(readPictures(undefined)).toEqual([]);
    for (const wrong of [[new Uint8Array([1, 2, 3, 4])], ["x"], [new Uint8Array()]]) expect(() => readPictures(wrong)).toThrow("can't be sent");
    expect(() => readPictures(Array(11).fill(PNG))).toThrow("10 pictures");
  });

  test("an id that isn't a chat is refused", () => {
    const folder = temporary();
    writeFileSync(join(folder, "keep.jsonl"), "x");
    const chats = new Chats(folder);
    for (const work of [() => chats.remove("../keep"), () => chats.switchTo("../keep"), () => chats.rename("", "a")])
      expect(work).toThrow("gone");
    expect(existsSync(join(folder, "keep.jsonl"))).toBe(true);
  });

  test("a damaged index costs the names, not the chats", () => {
    const folder = temporary();
    new Chats(folder).open.add(user("one"));
    writeFileSync(join(folder, "chats.json"), "{");
    expect(titles(new Chats(folder))).toEqual(["one"]);
  });
});

describe("assistant", () => {
  function setUp(script: (session: Session, say: (text: string) => void, think: (text: string) => void) => Promise<void> | void, stop = () => {}) {
    let session: Session;
    const begin = vi.fn(async (given: Session) => void (session = given));
    const reply = vi.fn(async (_: string, say: (text: string) => void, think?: (text: string) => void, _pictures?: string[]) => script(session, say, think!));
    const brain: Brain = { begin, reply, stop: async () => stop() };
    const folder = temporary();
    const [memory, chats] = [new Memory(folder), new Chats(folder)];
    const character = { name: "Pip", persona: "A small robot.", moods: ["neutral", "happy"], gestures: ["nod"] };
    return { memory, chats, begin, reply, assistant: new Assistant(brain, memory, chats, character) };
  }

  test("the brain gets the pictures, and only the latest ones again after a fresh start", async () => {
    const { assistant, chats, begin, reply } = setUp((_, say) => say("Nice."));
    await assistant.say("look", () => {}, undefined, { pictures: [PNG, PNG, PNG] });
    await assistant.say("", () => {}, undefined, { pictures: [JPEG, JPEG] });
    const [first, second] = chats.open.recent(100).flatMap(({ pictures }) => (pictures ? [pictures.map((one) => join(chats.folder, one))] : []));
    expect(reply.mock.calls.map((call) => call[3])).toEqual([first, second]);
    assistant.refresh();
    await assistant.say("and?", () => {});
    expect(begin.mock.calls[1]![0].history).toEqual([
      { from: "user", text: expect.stringMatching(/^<app>1 more .*\nlook$/), pictures: first!.slice(1) },
      { from: "character", text: "Nice." },
      { from: "user", text: "", pictures: second },
      { from: "character", text: "Nice." },
    ]);
  });

  test("strips moods from what it keeps", async () => {
    const { assistant, chats } = setUp((_, say) => say("[happy] Hi!"));
    const pieces: Piece[] = [];
    await assistant.say("hello", (piece) => pieces.push(piece));
    expect(pieces[0]).toEqual({ type: "mood", mood: "happy" });
    expect(chats.open.recent(100)).toEqual([
      { from: "user", text: "hello" },
      { from: "character", text: "Hi!" },
    ]);
  });

  test("keeps the thinking and the steps apart from the words", async () => {
    const { assistant, chats, memory, begin } = setUp(async (session, say, think) => {
      think("**Tea");
      think("**");
      await session.callTool("remember", { fact: "Likes tea" });
      await session.callTool("fly", {});
      say("[happy] Noted!");
    });
    const seen: Thinking[] = [];
    let words = "";
    await assistant.say("I like tea", (piece) => piece.type === "text" && (words += piece.text), (thinking) => seen.push(thinking));
    const parts = [
      { type: "summary", text: "**Tea**" },
      { type: "step", name: "Remember", about: "Likes tea" },
      { type: "step", name: "Fly", problem: "There is no tool called fly." },
    ];
    expect(memory.facts).toEqual(["Likes tea"]);
    expect(words).toBe("Noted!");
    expect(seen[0]).toEqual({ parts: [{ type: "summary", text: "**Tea" }] });
    expect(seen.at(-1)).toEqual({ parts, seconds: 1 });
    expect(chats.open.recent(100).at(-1)).toEqual({ from: "character", text: "Noted!", thinking: { parts, seconds: 1 } });
    expect(begin).toHaveBeenCalledTimes(1);
  });

  test("thinking survives a restart, and a damaged one costs only itself", () => {
    const folder = temporary();
    const thinking: Thinking = { parts: [{ type: "summary", text: "**Hm**" }], seconds: 4 };
    const { open } = new Chats(folder);
    open.add({ from: "character", text: "Hi.", thinking });
    open.add({ from: "character", text: "Ho.", thinking: { parts: [null, { type: "step" }] } as any });
    expect(new Chats(folder).open.recent(100)).toEqual([{ from: "character", text: "Hi.", thinking }, { from: "character", text: "Ho." }]);
  });

  test("tells news by itself, but does nothing else until the user speaks", async () => {
    const box = {
      tools: [
        { name: "look", description: "", parameters: {}, unasked: true },
        { name: "act", description: "", parameters: {} },
      ],
      news: vi.fn().mockReturnValueOnce(["A task is done."]).mockReturnValue([]),
      call: vi.fn(async () => ({ ok: true, text: "Yes." })),
    };
    let session: Session;
    const replies: string[] = [];
    const results: boolean[] = [];
    const brain: Brain = {
      begin: async (started) => void (session = started),
      reply: async (text, say) => {
        replies.push(text);
        for (const name of ["look", "act"]) results.push((await session.callTool(name, {})).ok);
        say("It's done!");
      },
      stop: async () => {},
    };
    const folder = temporary();
    const chats = new Chats(folder);
    const assistant = new Assistant(brain, new Memory(folder), chats, { name: "Pip", persona: "", moods: ["neutral"], gestures: [] }, [box]);
    await assistant.tellNews(() => {});
    expect(replies[0]).toContain("<app>A task is done.</app>");
    expect(results).toEqual([true, false]);
    expect(chats.open.recent(100)).toMatchObject([{ from: "character", text: "It's done!" }]);
    // Nothing new, so nothing to say.
    await assistant.tellNews(() => {});
    expect(replies.length).toBe(1);
    await assistant.say("Go on.", () => {});
    expect(results).toEqual([true, false, true, true]);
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

  test("each chat has its own history, and memory is shared", async () => {
    const { assistant, chats, memory, begin } = setUp((_, say) => say("Hi."));
    await assistant.say("one", () => {});
    const first = chats.open.id;
    await memory.call("remember", { fact: "Likes tea" });
    await assistant.leave(() => chats.start());
    await assistant.say("two", () => {});
    expect(begin.mock.calls[1]![0].history).toEqual([]);
    expect(begin.mock.calls[1]![0].instructions).toContain("Likes tea");
    await assistant.leave(() => chats.switchTo(first));
    await assistant.say("three", () => {});
    expect(begin.mock.calls[2]![0].history.map((message) => message.text)).toEqual(["one", "Hi."]);
  });

  test("leaving during a reply keeps it in its own chat", async () => {
    let stop = () => {};
    const { assistant, chats } = setUp(
      (_, say) => (say("Well"), new Promise<void>((resolve) => (stop = resolve))),
      () => stop(),
    );
    const reply = assistant.say("one", () => {});
    await vi.waitFor(() => expect(chats.open.empty).toBe(false));
    const old = chats.open;
    await assistant.leave(() => chats.start());
    await reply;
    expect(old.recent(100).map((message) => message.text)).toEqual(["one", "Well"]);
    expect(chats.open.empty).toBe(true);
  });

  test("leaving before the brain is ready doesn't wait for a reply", async () => {
    const reply = vi.fn();
    const { assistant, chats } = setUp(reply);
    const said = assistant.say("one", () => {});
    await assistant.leave(() => chats.start());
    await said;
    expect(reply).not.toHaveBeenCalled();
    expect(chats.list().all.map((chat) => chat.title)).toEqual(["one"]);
  });

  test("an unknown tool is refused", async () => {
    const { assistant } = setUp(async (session) => {
      expect((await session.callTool("exec_command", {})).ok).toBe(false);
    });
    await assistant.say("hi", () => {});
  });
});
