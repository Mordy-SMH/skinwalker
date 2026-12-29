// Stands in for the sandbox: speaks agent-task's lines, and "runs" a command by repeating it.
import { createInterface } from "node:readline";

const tell = (message) => console.log(JSON.stringify(message));
const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
const next = async () => {
  const { value, done } = await lines.next();
  return done ? process.exit() : JSON.parse(Buffer.from(value, "base64"));
};
const task = await next();
tell({ type: "step", text: "Thinking it through" });
if (task.brain === "app") {
  tell({ type: "ready", prompt: "You are an agent.", tools: [{ name: "bash", description: "Run.", inputSchema: { type: "object", properties: { command: { type: "string" } } } }] });
  for (;;) {
    const order = await next();
    if (order.done) {
      tell({ type: "end", ok: order.ok, text: order.text });
      break;
    }
    tell({ type: "answer", call: order.call, ok: true, text: `ran ${order.args.command}` });
  }
} else if (task.brief === "crash") {
  console.log("Traceback: it broke");
} else if (task.brief === "wait") {
  await next();
} else {
  tell({ type: "file", path: "a.txt", data: Buffer.from("hi").toString("base64") });
  tell({ type: "end", ok: true, text: `Did ${task.brief} with ${task.model}, ${task.effort}, ${task.minutes}.` });
}
process.stdin.destroy();
