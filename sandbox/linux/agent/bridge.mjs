// Gives Claude Code its tools, as an MCP server. Each call is passed to the hands, and nothing runs here.
import { createHash } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { createInterface } from "node:readline";

const text = (description) => ({ type: "string", description });
const number = (description) => ({ type: "integer", description });
const object = (properties, required) => ({ type: "object", properties, required, additionalProperties: false });
const path = text("A path on your computer. Relative ones start at /work.");

const tools = [
  {
    name: "bash",
    description: "Run a bash command in /work and get what it prints. Start servers in the background with &.",
    inputSchema: object({ command: text("The command"), timeout_seconds: number("120 unless you say otherwise, 1800 at most") }, ["command"]),
  },
  {
    name: "read_file",
    description: "Read a text file, with line numbers.",
    inputSchema: object({ path, first_line: number("1 unless you say otherwise"), lines: number("1000 unless you say otherwise") }, ["path"]),
  },
  { name: "write_file", description: "Create or replace a text file.", inputSchema: object({ path, text: text("The whole file") }, ["path", "text"]) },
  {
    name: "edit_file",
    description: "Replace a piece of text in a file. It must match exactly, and be there only once unless everywhere is set.",
    inputSchema: object({ path, old: text("The text to replace"), new: text("The text to put there"), everywhere: { type: "boolean" } }, ["path", "old", "new"]),
  },
  {
    name: "ask",
    description: "Ask the user's assistant something, and wait for the answer. The assistant may have to ask the user first, so it can take long.",
    inputSchema: object({ question: text("Everything you need to know at once, with the choices you see and the one you would pick") }, ["question"]),
  },
];

function use(tool, args) {
  return new Promise((resolve, reject) => {
    const socket = connect("/run/agent/hands.sock");
    let answer = "";
    socket.setEncoding("utf8");
    socket.on("connect", () => socket.write(`${JSON.stringify({ tool, args })}\n`));
    socket.on("data", (more) => (answer += more));
    socket.on("error", reject);
    socket.on("end", () => {
      try {
        resolve(JSON.parse(answer));
      } catch {
        reject(new Error("The computer stopped before it answered."));
      }
    });
  });
}

/** agent-task sees the question go by, and puts the answer in this file. */
async function answerTo(question) {
  const file = `/tmp/answer-${createHash("sha256").update(question).digest("hex")}`;
  for (;;) {
    try {
      const answer = JSON.parse(readFileSync(file, "utf8"));
      rmSync(file);
      return answer;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
}

const replies = {
  initialize: ({ protocolVersion }) => ({ protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "computer", version: "1.0.0" } }),
  ping: () => ({}),
  "tools/list": () => ({ tools }),
  "tools/call": async ({ name, arguments: args = {} }) => {
    const answer = await (name === "ask" ? answerTo(String(args.question)) : use(name, args)).catch((error) => ({ ok: false, text: String(error.message) }));
    return { content: [{ type: "text", text: String(answer.text) }], isError: !answer.ok };
  },
};

createInterface({ input: process.stdin }).on("line", async (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  const reply = replies[method];
  const answer = reply ? { result: await reply(params ?? {}) } : { error: { code: -32601, message: "Not supported." } };
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, ...answer })}\n`);
});
