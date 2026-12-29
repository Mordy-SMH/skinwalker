import { expect, test } from "vitest";
import type { Brain, Session } from "../src/core/brain.ts";
import { consult } from "../src/core/consult.ts";

const asked = { request: "a snake game please", brief: "Make snake.", earlier: [{ id: "1", text: "Size?", by: "user" as const, answer: "Big" }], question: "Which language?" };

async function run(calls: [string, Record<string, unknown>][]) {
  let session: Session;
  let message = "";
  const brain: Brain = {
    begin: async (started) => void (session = started),
    reply: async (text) => {
      message = text;
      for (const [name, args] of calls) await session.callTool(name, args);
    },
    stop: async () => {},
  };
  return { answer: await consult(brain, asked), session: session!, message };
}

test("sees the task and nothing else", async () => {
  const { answer, session, message } = await run([["answer", { answer: " Python. " }]]);
  expect(answer).toBe("Python.");
  expect(session.history).toEqual([]);
  expect(session.tools.map(({ name }) => name)).toEqual(["answer", "ask_user"]);
  for (const part of ["a snake game please", "Make snake.", "Size?", "Big", "Which language?"]) expect(message).toContain(part);
});

test("leaves it to the user when in doubt", async () => {
  expect((await run([])).answer).toBeNull();
  expect((await run([["answer", { answer: "" }]])).answer).toBeNull();
  expect((await run([["ask_user", { why: "taste" }], ["answer", { answer: "x" }]])).answer).toBeNull();
});
