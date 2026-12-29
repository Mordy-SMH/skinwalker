import { expect, test } from "vitest";
import { addressOf, findFile, linkTo } from "../src/core/links.ts";

const snake = { id: "1a2b3c4d", title: "Snake game", files: ["src/snake.py", "How to play (easy).txt", "100%.png", "a%20b.txt", "a b.txt", "x/same.txt", "y/same.txt"] };
const older = { id: "00000000", title: "laptops", files: ["report.md", "src/snake.py"] };
const nothing = { id: "99999999", title: "nothing", files: [] };
const tasks = [snake, older, nothing];
const found = (link: string) => {
  const target = findFile(link, tasks);
  return target && `${target.id}/${target.path}`;
};

test("a link that the app made leads back to its file", () => {
  for (const path of ["", "src", ...snake.files]) expect(findFile(addressOf({ id: snake.id, path }), tasks)).toEqual({ id: snake.id, title: snake.title, path });
  expect(linkTo(snake, "How to play (easy).txt")).toBe("[How to play (easy).txt](task:1a2b3c4d/How%20to%20play%20%28easy%29.txt)");
  expect(linkTo(snake)).toBe("[the files](task:1a2b3c4d)");
});

test.each([
  ["task:1a2b3c4d/work/src/snake.py", "1a2b3c4d/src/snake.py"],
  ["task:1a2b3c4d//work/src/snake.py", "1a2b3c4d/src/snake.py"],
  ["task:1A2B3C4D/snake.py", "1a2b3c4d/src/snake.py"],
  ["task:1a2b3c4d/How to play (easy).txt", "1a2b3c4d/How to play (easy).txt"],
  ["task:snake-game/src/snake.py", "1a2b3c4d/src/snake.py"],
  ["task:snake-game", "1a2b3c4d/"],
  ["task:ID/src/snake.py", "1a2b3c4d/src/snake.py"],
  ["task:report.md", "00000000/report.md"],
  ["task:/work/snake.py", "1a2b3c4d/src/snake.py"],
  ["sandbox:/work/report.md", "00000000/report.md"],
  ["/work/src/snake.py", "1a2b3c4d/src/snake.py"],
  ["src/snake.py", "1a2b3c4d/src/snake.py"],
  ["C:\\Users\\x\\tasks\\00000000\\src\\snake.py", "00000000/src/snake.py"],
])("%s is a little off, and still leads to %s", (link, target) => expect(found(link)).toBe(target));

test("a file is also found in a task that carries on from the one in the link", () => {
  const better = { id: "22222222", title: "better snake", files: ["src/snake.py", "highscore\u00e9.txt"], after: snake.id };
  const all = [better, snake, older];
  expect(findFile("task:1a2b3c4d/highscoree\u0301.txt", all)).toMatchObject({ id: better.id, path: "highscore\u00e9.txt" });
  expect(findFile("task:22222222/100%.png", all)).toMatchObject({ id: snake.id });
  expect(findFile("task:1a2b3c4d/snake.py", all)).toMatchObject({ id: snake.id });
  expect(findFile("task:22222222/report.md", all)).toBeNull();
});

test.each([
  "task:1a2b3c4d/report.md", // Another task's file
  "task:1a2b3c4d/same.txt", // Two of them
  "task:1a2b3c4d/invented.py",
  "task:deadbeef/report.md", // A deleted task
  "task:99999999",
  "task:ID",
  "task:",
  "/work",
  "",
  "https://example.com/report.md",
])("%s leads nowhere", (link) => expect(found(link)).toBeNull());
