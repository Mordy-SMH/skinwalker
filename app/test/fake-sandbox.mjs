// Stands in for the sandbox: speaks agent-task's lines, and "runs" a command by repeating it.
import { createInterface } from "node:readline";

const tell = (message) => console.log(JSON.stringify(message));
const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
const next = async () => {
  const { value, done } = await lines.next();
  return done ? process.exit() : JSON.parse(Buffer.from(value, "base64"));
};
const old = process.argv[2] === "old";
if (!old) tell({ type: "hello", version: 2 });
const task = await next();
const files = [];
for (let i = 0; i < (old ? 0 : task.files); i++) files.push(await next());
tell({ type: "step", text: "Thinking it through" });
if (task.brain === "app") {
  tell({ type: "ready", prompt: "You are an agent.", tools: [{ name: "bash", description: "Run.", inputSchema: { type: "object", properties: { command: { type: "string" } } } }, { name: "ask", description: "Ask.", inputSchema: { type: "object", properties: { question: { type: "string" } } } }] });
  for (;;) {
    const order = await next();
    if (order.name === "ask") tell({ type: "question", id: order.call, text: order.args.question });
    else if (order.answer) tell({ type: "answer", call: order.answer, ok: order.ok, text: order.text });
    else if (order.done) {
      tell({ type: "end", ok: order.ok, text: order.text });
      break;
    } else tell({ type: "answer", call: order.call, ok: true, text: `ran ${order.args.command}` });
  }
} else if (task.brief === "crash") {
  console.log("Traceback: it broke");
} else if (task.brief === "ask") {
  tell({ type: "question", id: "q1", text: "Red or blue?" });
  const { answer, text } = await next();
  tell({ type: "end", ok: answer === "q1", text: `Told: ${text}` });
} else if (task.brief === "echo") {
  for (const { put, data } of files) tell({ type: "file", path: put, data });
  tell({ type: "end", ok: true, text: "Same as before." });
} else {
  tell({ type: "file", path: "a.txt", data: Buffer.from("hi").toString("base64") });
  tell({ type: "end", ok: true, text: `Did ${task.brief} with ${task.model}, ${task.effort}, ${task.minutes}.` });
}
process.stdin.destroy();
