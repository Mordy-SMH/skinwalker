import { linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Folders } from "../src/core/folders.ts";

let root: string;
let open: string;
let secret: string;
const make = () =>
  new Folders({ file: join(root, "app/folders.json"), offLimits: [join(root, "app")], record: vi.fn(), changed: vi.fn() });

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "skinwalker-")));
  open = join(root, "open");
  secret = join(root, "private/secret.txt");
  for (const folder of ["open/sub", "open-too", "private", "app"]) mkdirSync(join(root, folder), { recursive: true });
  writeFileSync(join(open, "note.txt"), "hello");
  writeFileSync(join(root, "open-too/near.txt"), "SECRET");
  writeFileSync(secret, "SECRET");
  writeFileSync(join(root, "app/auth.json"), "SECRET");
});
afterEach(() => rmSync(root, { recursive: true }));

/** Junctions are what Windows allows without administrator rights. */
const linkFolder = (to: string, from: string) => symlinkSync(to, from, "junction");
const read = (folders: Folders, path: string) => folders.call("read_file", { path });
const write = (folders: Folders, path: string, replace = false) => folders.call("write_file", { path, text: "new", replace });

test("starts empty and reaches nothing", async () => {
  const folders = make();
  expect(folders.show()).toEqual([]);
  expect((await read(folders, join(open, "note.txt"))).ok).toBe(false);
  expect((await folders.call("list_folder", { path: root })).ok).toBe(false);
});

test("reads an opened folder, but can't change it", async () => {
  const folders = make();
  folders.add(open);
  expect(folders.show()).toEqual([{ path: open, write: false }]);
  expect((await folders.call("list_folder", { path: open })).text.split("\n").sort()).toEqual(["note.txt", expect.stringMatching(/^sub/)]);
  expect((await read(folders, join(open, "note.txt"))).text).toBe("hello");
  expect((await write(folders, join(open, "new.txt"))).ok).toBe(false);
  expect((await write(folders, join(open, "note.txt"), true)).ok).toBe(false);
  expect(readFileSync(join(open, "note.txt"), "utf8")).toBe("hello");
});

test("changes files only where the user allows it", async () => {
  const folders = make();
  folders.add(open);
  folders.setWrite(open, true);
  expect((await write(folders, join(open, "deep/er/new.txt"))).ok).toBe(true);
  expect(readFileSync(join(open, "deep/er/new.txt"), "utf8")).toBe("new");
  expect((await write(folders, join(open, "note.txt"))).ok).toBe(false);
  expect((await write(folders, join(open, "note.txt"), true)).ok).toBe(true);
  expect(readFileSync(join(open, "note.txt"), "utf8")).toBe("new");
  expect(readdirSync(open).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  folders.setWrite(open, false);
  expect((await write(folders, join(open, "note.txt"), true)).ok).toBe(false);
});

describe("nothing outside is reachable", () => {
  const ways: Record<string, () => string> = {
    "a plain path": () => secret,
    "a neighbour with a similar name": () => join(root, "open-too/near.txt"),
    "dots": () => `${open}/../private/secret.txt`,
    "dots through a folder that isn't there": () => `${open}/nope/../../private/secret.txt`,
    "a linked folder": () => (linkFolder(join(root, "private"), join(open, "way")), join(open, "way/secret.txt")),
    "a link to a link": () => {
      linkFolder(join(root, "private"), join(open, "sub/one"));
      linkFolder(join(open, "sub/one"), join(open, "two"));
      return join(open, "two/secret.txt");
    },
    "a second name for the file": () => (linkSync(secret, join(open, "same.txt")), join(open, "same.txt")),
    "a relative path": () => "private/secret.txt",
    "a path with a null in it": () => `${open}/note.txt\0/../../private/secret.txt`,
  };

  test.each(Object.keys(ways))("%s", async (way) => {
    const folders = make();
    folders.add(open);
    folders.setWrite(open, true);
    const path = ways[way]!();
    const before = readFileSync(secret, "utf8");
    const result = await read(folders, path);
    expect(result.ok).toBe(false);
    expect(result.text).not.toContain("SECRET");
    expect((await write(folders, path, true)).ok).toBe(false);
    expect(readFileSync(secret, "utf8")).toBe(before);
  });

  test("a new file through a linked folder", async () => {
    const folders = make();
    folders.add(open);
    folders.setWrite(open, true);
    linkFolder(join(root, "private"), join(open, "way"));
    linkFolder(join(root, "private/missing"), join(open, "nowhere"));
    for (const path of ["way/new.txt", "way/a/new.txt", "nowhere/new.txt", "nowhere"])
      expect((await write(folders, join(open, path))).ok).toBe(false);
    expect(readdirSync(join(root, "private"))).toEqual(["secret.txt"]);
  });

  test("a folder that was swapped for a link after the user picked it", async () => {
    const folders = make();
    folders.add(open);
    renameSync(open, join(root, "moved"));
    linkFolder(join(root, "private"), open);
    expect((await read(folders, join(open, "secret.txt"))).ok).toBe(false);
  });
});

test("the app's own files stay closed, even inside an opened folder", async () => {
  const folders = make();
  expect(() => folders.add(join(root, "app"))).toThrow("belongs to this app");
  folders.add(root);
  folders.setWrite(root, true);
  expect((await read(folders, secret)).ok).toBe(true);
  expect((await read(folders, join(root, "app/auth.json"))).ok).toBe(false);
  expect((await write(folders, join(root, "app/folders.json"), true)).ok).toBe(false);
  expect((await folders.call("list_folder", { path: join(root, "app") })).ok).toBe(false);
});

test("the character has no way to change the list", async () => {
  const folders = make();
  expect(folders.tools.map((tool) => tool.name)).toEqual(["list_folder", "read_file", "write_file"]);
  for (const name of ["add", "setWrite", "remove"]) await folders.call(name, { path: open, write: true, text: "x", replace: true });
  expect(folders.show()).toEqual([]);
});

test("removing a folder closes it, and the list survives a restart", async () => {
  const folders = make();
  folders.add(open);
  folders.add(join(root, "private"));
  folders.setWrite(open, true);
  folders.remove(join(root, "private"));
  expect((await read(folders, secret)).ok).toBe(false);
  expect(make().show()).toEqual([{ path: open, write: true }]);
  expect(folders.canChange(join(open, "sub/tool.exe"))).toBe(true);
  expect(folders.canChange(secret)).toBe(false);
});

test("a damaged list opens nothing", async () => {
  writeFileSync(join(root, "app/folders.json"), '[{"path":"/"}]');
  const folders = make();
  expect(folders.problem).toContain("damaged");
  expect((await read(folders, secret)).ok).toBe(false);
  expect(() => folders.add(open)).toThrow("damaged");
});

test("long files come in parts, and other kinds are refused", async () => {
  const folders = make();
  folders.add(open);
  writeFileSync(join(open, "long.txt"), "a".repeat(20_000) + "end");
  writeFileSync(join(open, "picture.png"), Buffer.from([1, 0, 2]));
  expect((await read(folders, join(open, "long.txt"))).text).toContain("start 20000");
  expect((await folders.call("read_file", { path: join(open, "long.txt"), start: 20_000 })).text).toBe("end");
  expect((await read(folders, join(open, "picture.png"))).ok).toBe(false);
  expect((await read(folders, open)).ok).toBe(false);
});
