import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { afterEach, describe, expect, test, vi } from "vitest";
import { Assistant } from "../src/core/assistant.ts";
import type { Session } from "../src/core/brain.ts";
import { Chats } from "../src/core/chats.ts";
import { textOf, Zip } from "../src/core/documents.ts";
import { Files, readNewFiles, type Look, type Seen } from "../src/core/files.ts";
import { Memory } from "../src/core/memory.ts";
import { kindOf, settle, type NewFile } from "../src/core/recognize.ts";

const folders: string[] = [];
afterEach(() => folders.splice(0).forEach((folder) => rmSync(folder, { recursive: true })));

const latin = (text: string) => Buffer.from(text, "latin1");
const MP4 = latin("\0\0\0\x20ftypisom");

/** A zip archive with these files. */
function zip(files: Record<string, string | Buffer>): Buffer {
  const parts: Buffer[] = [];
  const index: Buffer[] = [];
  let at = 0;
  for (const [name, content] of Object.entries(files)) {
    const packed = deflateRawSync(content);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(content.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(at, 42);
    index.push(entry, Buffer.from(name));
    parts.push(head, Buffer.from(name), packed);
    at += 30 + name.length + packed.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...index, end]);
}

describe("what a file is", () => {
  test.each([
    ["pdf", latin("%PDF-1.7")],
    ["document", zip({ a: "b" })],
    ["document", Buffer.from("const a = 1; // ü")],
    ["document", Buffer.from("\ufeffhi", "utf16le")],
    ["document", latin("caf\xe9")],
    ["video", MP4],
    ["video", latin("\x1a\x45\xdf\xa3")],
    ["sound", latin("\0\0\0\x20ftypM4A ")],
    ["sound", latin("ID3\x04")],
    ["sound", latin("RIFF\0\0\0\0WAVE")],
    ["sound", latin("\xff\xfb\x90\0")],
    ["other", latin("\0\0\0\x20ftypheic")],
    ["other", latin("MZ\x90\0\x03\0\0\0")],
    ["other", Buffer.alloc(0)],
  ])("%s", (kind, bytes) => expect(kindOf(bytes)).toBe(kind));

  test("one that can't be opened after all is something else", () => {
    expect(settle("video", { size: 1 })).toBe("other");
    expect(settle("video", { size: 1, seconds: 5, width: 2 })).toBe("video");
    expect(settle("video", { size: 1, seconds: 5, width: 0 })).toBe("sound");
    expect(settle("video", { size: 1, seconds: 9999, width: 2 })).toBe("other");
    expect(settle("document", { size: 60_000_000 })).toBe("other");
  });
});

describe("the text of a document", () => {
  test("plain text in any alphabet", () => {
    expect(textOf(Buffer.from("Grüße"))).toBe("Grüße");
    expect(textOf(Buffer.from("\ufeffGrüße", "utf16le"))).toBe("Grüße");
    expect(textOf(latin("caf\xe9"))).toBe("café");
    expect(textOf(latin("a\0b"))).toBeNull();
  });

  test("Word", () => {
    const row = "<w:tr><w:tc><w:p><w:r><w:t>a</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>b</w:t></w:r></w:p></w:tc></w:tr>";
    const xml = `<w:p><w:pPr><w:tabs><w:tab w:val="left"/></w:tabs></w:pPr><w:r><w:t xml:space="preserve">Tom &amp; </w:t></w:r><w:r><w:t>Jerry&#33;</w:t></w:r></w:p><w:p><w:r><w:delText>gone</w:delText></w:r></w:p>${row}${row}`;
    expect(textOf(zip({ "word/document.xml": xml }))).toBe("Tom & Jerry!\n\na\tb\na\tb");
  });

  test("PowerPoint, in the order of the slides", () => {
    const slide = (text: string) => `<a:p><a:r><a:t>${text}</a:t></a:r></a:p><a:p><a:r><a:t>more</a:t></a:r></a:p>`;
    const files = { "ppt/presentation.xml": "", "ppt/slides/slide10.xml": slide("ten"), "ppt/slides/slide2.xml": slide("two") };
    expect(textOf(zip(files))).toBe("Slide 2:\ntwo\nmore\n\nSlide 10:\nten\nmore");
  });

  test("Excel, with the columns in place", () => {
    const files = {
      "xl/workbook.xml": '<sheets><sheet name="Costs" sheetId="1" r:id="rId3"/></sheets>',
      "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId3" Type="x" Target="worksheets/sheet1.xml"/></Relationships>',
      "xl/sharedStrings.xml": "<sst><si><t>Tea</t></si><si><r><t>Cof</t></r><r><t>fee</t></r></si></sst>",
      "xl/worksheets/sheet1.xml":
        '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1"><f>1+1</f><v>2</v></c></row><row r="2"><c r="A2" s="1"/><c r="B2" t="s"><v>1</v></c><c r="C2" t="inlineStr"><is><t>hi</t></is></c></row>',
    };
    expect(textOf(zip(files))).toBe('Sheet "Costs":\nTea\t\t2\n\tCoffee\thi');
  });

  test("OpenDocument", () => {
    const xml = "<x>skip</x><office:body><text:h>Title</text:h><text:p>a<text:tab/>b &lt;c&gt;</text:p></office:body>";
    expect(textOf(zip({ mimetype: "m", "content.xml": xml }))).toBe("Title\na\tb <c>");
  });

  test("an archive is not a text, and a bomb or a broken one is an error", () => {
    expect(textOf(zip({ "a.txt": "x" }))).toBeNull();
    const bomb = zip({ big: Buffer.alloc(60_000_000) });
    expect(() => new Zip(bomb).read("big")).toThrow("too big");
    // The size it claims can be a lie.
    bomb.writeUInt32LE(5, bomb.lastIndexOf(latin("PK\x01\x02")) + 24);
    expect(() => new Zip(bomb).read("big")).toThrow();
    expect(() => textOf(latin("PK\x03\x04 nothing else"))).toThrow("damaged");
  });
});

describe("files in a chat", () => {
  async function setUp(name: string, bytes: Buffer, { hears = true, ...measured }: Partial<NewFile> & { hears?: boolean } = {}) {
    const folder = mkdtempSync(join(tmpdir(), "skinwalker-"));
    folders.push(folder);
    const path = join(folder, "mine");
    writeFileSync(path, bytes);
    const chats = new Chats(folder);
    const look = vi.fn(async (wanted: Look): Promise<Seen> =>
      wanted.what === "pdf"
        ? { images: ["p1", "p2"], texts: ["one", "two"], pages: 7 }
        : { images: wanted.times.map(String), ...(wanted.sound && { sound: "wav" }) },
    );
    const files = new Files({ chats, hears: () => hears, look });
    const begin = vi.fn(async (_: Session) => {});
    const reply = vi.fn(async (_: string, say: (text: string) => void) => say("Nice."));
    const character = { name: "Pip", persona: "", moods: [], gestures: [] };
    const assistant = new Assistant({ begin, reply, stop: async () => {} }, new Memory(folder), chats, character, [files]);
    await assistant.say("", () => {}, undefined, { files: [{ path, name, ...measured }] });
    const [kept] = chats.open.files;
    const id = kept!.file.split("/")[1]?.slice(0, 8);
    const call = (tool: string, args: object = {}) => files.call(tool, { file: id, ...args });
    return { folder, path, chats, look, begin, reply, assistant, files, kept: kept!, id, call };
  }

  test("a file is copied, survives a restart, and goes with the chat", async () => {
    const { folder, path, chats, kept } = await setUp("a <b>.txt", Buffer.from("hello"));
    expect(kept).toEqual({ file: expect.stringMatching(/\.data$/), name: "a <b>.txt", size: 5, kind: "document" });
    expect(existsSync(join(chats.folder, kept.file))).toBe(true);
    const after = new Chats(folder);
    expect(after.open.files).toEqual([kept]);
    expect(after.list().all[0]!.title).toBe("a <b>.txt");
    after.remove(after.open.id);
    expect(readdirSync(after.folder)).toEqual([]);
    expect(existsSync(path)).toBe(true);
  });

  test("the brain is told about a file, also after a fresh start", async () => {
    const { reply, assistant, begin, id } = await setUp("a <b>.txt", Buffer.from("hello"));
    const note = `id ${id}, name "a b .txt", 5 bytes. Use open_file`;
    expect(reply.mock.calls[0]![0]).toContain(note);
    assistant.refresh();
    await assistant.say("and?", () => {});
    expect(begin.mock.calls[1]![0].history[0]!.text).toContain(note);
  });

  test("a kind nobody can open isn't kept, and the brain knows only its name", async () => {
    const { reply, kept, chats } = await setUp("setup.exe", latin("MZ\0\0"));
    expect(kept).toMatchObject({ file: "", kind: "other" });
    expect(readdirSync(chats.folder)).toHaveLength(1);
    expect(reply.mock.calls[0]![0]).toContain('"setup.exe", 4 bytes. You can\'t open');
  });

  test("a long text comes in parts", async () => {
    const { call } = await setUp("long.txt", Buffer.from("a".repeat(20_000) + "b".repeat(10)));
    expect((await call("open_file")).text).toMatch(/^a{20000}\n\n\(Characters 0 to 20000 of 20010\.\)$/);
    expect((await call("open_file", { start: 20_000 })).text).toBe("bbbbbbbbbb\n\n(Characters 20000 to 20010 of 20010.)");
  });

  test("an archive is listed, and a file in it can be opened", async () => {
    const { call } = await setUp("code.zip", zip({ "src/a.ts": "let a;", "b.bin": "\0" }));
    expect((await call("open_file")).text).toBe("An archive with:\nsrc/a.ts (6 bytes)\nb.bin (1 bytes)");
    expect((await call("open_file", { inside: "src/a.ts" })).text).toBe("let a;");
    expect(await call("open_file", { inside: "b.bin" })).toEqual({ ok: false, text: "This kind of file can't be read." });
    expect((await call("open_file", { inside: "../x" })).ok).toBe(false);
  });

  test("a PDF comes as text and pictures", async () => {
    const { call, look } = await setUp("a.pdf", latin("%PDF-1.7"));
    const result = await call("open_file", { page: 3 });
    expect(look.mock.calls[0]![0]).toMatchObject({ what: "pdf", from: 3, most: 5 });
    expect(result).toEqual({ ok: true, images: ["p1", "p2"], text: "Page 3:\none\n\nPage 4:\ntwo\n\n(Pages 3 to 4 of 7, also as pictures.)" });
  });

  const film = { seconds: 300, width: 1920, height: 1080 };

  test("of a video come the frames, and the sound of up to two minutes", async () => {
    const { call, look } = await setUp("party.mp4", MP4, film);
    const result = await call("play_file", { from: 0, to: 300, frames: 3 });
    expect(look.mock.calls[0]![0]).toMatchObject({ times: [50, 150, 250], side: 1536, sound: { from: 0, to: 120 } });
    expect(result).toEqual({
      ok: true,
      text: "Frames at 50.0, 150.0, 250.0 s. With the sound from 0.0 to 120.0 s.",
      images: ["50", "150", "250"],
      sound: "wav",
    });
    await call("play_file", { from: 290, to: 9999, frames: 500 });
    const { times, side } = look.mock.calls[1]![0] as Look & { what: "media" };
    expect([times.length, side, Math.max(...times) < 300]).toEqual([20, 768, true]);
  });

  test("a model that can't hear gets no sound, and knows it", async () => {
    const { call, files } = await setUp("party.mp4", MP4, { ...film, hears: false });
    expect((await call("play_file", { from: 0, to: 10, frames: 1 })).text).toContain("Without sound");
    expect(files.about()).toContain("can't hear");
    const song = await setUp("song.mp3", latin("ID3\x04"), { seconds: 9, hears: false });
    expect(await song.call("play_file", { from: 0, to: 9, frames: 1 })).toMatchObject({ ok: false, text: expect.stringContaining("can't hear") });
  });

  test("the steps behind a reply name the file, not its id", async () => {
    const { files, id } = await setUp("party.mp4", MP4, film);
    expect(files.tools.map((tool) => tool.subject?.({ file: id }))).toEqual(["party.mp4", "party.mp4"]);
    expect(files.tools[0]!.subject?.({ file: "x" })).toBe("");
  });

  test("what goes wrong is said", async () => {
    const { call, look, files } = await setUp("party.mp4", MP4, film);
    look.mockRejectedValueOnce(new Error("It took too long."));
    expect(await call("play_file")).toEqual({ ok: false, text: "The file couldn't be read: It took too long." });
    expect((await call("open_file")).text).toContain("Use play_file");
    expect((await files.call("open_file", { file: "../x" })).ok).toBe(false);
    const missing = { path: join(tmpdir(), "not-there"), name: "x" };
    await expect((await setUp("a.txt", Buffer.from("a"))).assistant.say("", () => {}, undefined, { files: [missing] })).rejects.toThrow("“x” couldn't be added");
  });

  test("the page's word is checked", () => {
    expect(readNewFiles([{ path: "/a", name: "a", seconds: Infinity, width: "1" }], 10)).toEqual([{ path: "/a", name: "a" }]);
    expect(() => readNewFiles([{ path: "", name: "a" }], 10)).toThrow("saved on this PC");
    expect(() => readNewFiles(Array(11).fill({ path: "/a", name: "a" }), 10)).toThrow("10 files");
  });
});
