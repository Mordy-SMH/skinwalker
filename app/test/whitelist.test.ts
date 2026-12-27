import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { Whitelist } from "../src/core/whitelist.ts";

const folders: string[] = [];
afterEach(() => folders.splice(0).forEach((folder) => rmSync(folder, { recursive: true })));

function setUp(saved?: string) {
  const folder = mkdtempSync(join(tmpdir(), "skinwalker-"));
  folders.push(folder);
  const options = {
    file: join(folder, "whitelist.json"),
    carryOut: vi.fn(async () => "Done."),
    record: vi.fn(),
    changed: vi.fn(),
    canChange: vi.fn(() => false),
  };
  if (saved !== undefined) writeFileSync(options.file, saved);
  return { ...options, list: new Whitelist(options), again: () => new Whitelist(options) };
}

const notepad = {
  name: "open notepad",
  description: "Opens Notepad.",
  why: "You asked.",
  program: "C:\\Windows\\System32\\notepad.exe",
};
const { program: _, ...base } = notepad;

test("starts empty and runs nothing", async () => {
  const { list, carryOut, record } = setUp();
  expect(list.show()).toEqual({ approved: [], requests: [] });
  expect((await list.call("run_command", { name: "open notepad" })).ok).toBe(false);
  expect(carryOut).not.toHaveBeenCalled();
  expect(record).toHaveBeenCalledWith({ event: "refused", name: "open notepad" });
});

test("a request can't run until the user approves it", async () => {
  const { list, carryOut } = setUp();
  expect((await list.call("request_command", { ...notepad, arguments: ["a b"] })).ok).toBe(true);
  expect((await list.call("run_command", { name: notepad.name })).ok).toBe(false);
  expect(carryOut).not.toHaveBeenCalled();

  list.decide(list.show().requests[0]!.id, true);
  expect(carryOut).not.toHaveBeenCalled();
  expect(list.news()).toEqual(['The user approved your request for "open notepad".']);
  expect(list.news()).toEqual([]);
  expect((await list.call("run_command", { name: notepad.name })).ok).toBe(true);
  expect(carryOut).toHaveBeenCalledExactlyOnceWith({ run: [notepad.program, "a b"] });
});

test("the character has no way to approve, add or remove", async () => {
  const { list } = setUp();
  expect(list.tools.map((tool) => tool.name)).toEqual(["list_commands", "run_command", "request_command"]);
  await list.call("request_command", notepad);
  const { id } = list.show().requests[0]!;
  for (const name of ["decide", "remove", "approve", "save"]) await list.call(name, { id, approve: true, name: notepad.name });
  await list.call("request_command", { ...notepad, name: "other", approved: true, id });
  expect(list.show().approved).toEqual([]);
});

test("a declined request is gone and can't be filed again", async () => {
  const { list } = setUp();
  await list.call("request_command", notepad);
  list.decide(list.show().requests[0]!.id, false);
  expect(list.show()).toEqual({ approved: [], requests: [] });
  expect((await list.call("request_command", { ...notepad, name: "try again" })).ok).toBe(false);
});

test("a removed command stops working", async () => {
  const { list, carryOut } = setUp();
  await list.call("request_command", notepad);
  list.decide(list.show().requests[0]!.id, true);
  list.remove(notepad.name);
  expect((await list.call("run_command", { name: notepad.name })).ok).toBe(false);
  expect(carryOut).not.toHaveBeenCalled();
});

test("a program the character could have swapped doesn't run", async () => {
  const { list, carryOut, canChange } = setUp();
  await list.call("request_command", notepad);
  list.decide(list.show().requests[0]!.id, true);
  canChange.mockReturnValue(true);
  expect((await list.call("run_command", { name: notepad.name })).ok).toBe(false);
  expect(carryOut).not.toHaveBeenCalled();
});

test("an approved command can't be replaced by a request", async () => {
  const { list } = setUp();
  await list.call("request_command", notepad);
  list.decide(list.show().requests[0]!.id, true);
  const swap = await list.call("request_command", { ...notepad, name: "Open Notepad", program: "C:\\other.exe" });
  expect(swap.ok).toBe(false);
});

test("the list and open requests survive a restart", async () => {
  const { list, again } = setUp();
  await list.call("request_command", notepad);
  list.decide(list.show().requests[0]!.id, true);
  await list.call("request_command", { ...base, name: "music", link: "spotify:" });
  expect(again().show()).toEqual(list.show());
});

test("a damaged list allows nothing and is left alone", async () => {
  const { list, file, carryOut } = setUp('{"approved":[{"name":"x"}],"requests":[]}');
  expect(list.problem).toContain("damaged");
  expect((await list.call("request_command", notepad)).ok).toBe(false);
  expect((await list.call("run_command", { name: "x" })).ok).toBe(false);
  expect(carryOut).not.toHaveBeenCalled();
  expect(readFileSync(file, "utf8")).toContain('"x"');
});

test("only five requests can wait at once", async () => {
  const { list } = setUp();
  for (let i = 0; i < 9; i++) await list.call("request_command", { ...notepad, name: `n${i}` });
  expect(list.show().requests).toHaveLength(5);
});

describe("refuses to file", () => {
  test.each([
    ["neither a program nor a link", base],
    ["both at once", { ...notepad, link: "spotify:" }],
    ["a program without its full path", { ...base, program: "notepad.exe" }],
    ["a path that wanders", { ...base, program: "C:\\Windows\\..\\evil.exe" }],
    ["a network path", { ...base, program: "\\\\server\\evil.exe" }],
    ["a batch file", { ...base, program: "C:\\run.bat" }],
    ["a hidden stream", { ...base, program: "C:\\a.txt:evil.exe" }],
    ["a file link", { ...base, link: "file:///C:/evil.exe" }],
    ["a path as a link", { ...base, link: "C:\\evil.exe" }],
    ["reversed text", { ...notepad, arguments: ["a\u202Eb"] }],
    ["a zero-width space", { ...notepad, name: "open\u200B notepad" }],
    ["a line break", { ...notepad, arguments: ["a\nb"] }],
    ["an argument that isn't text", { ...notepad, arguments: [{ a: 1 }] }],
    ["no reason", { ...notepad, why: "" }],
    ["a very long argument", { ...notepad, arguments: ["x".repeat(501)] }],
  ])("%s", async (_, request) => {
    const { list, file } = setUp();
    expect((await list.call("request_command", request)).ok).toBe(false);
    expect(existsSync(file)).toBe(false);
  });
});
