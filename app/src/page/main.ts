import { CharacterView } from "../../../character-renderer/src";
import type { Bridge, Shown } from "../bridge.ts";
import { requestMoment, taskMoment } from "../core/animations.ts";
import type { Message } from "../core/brain.ts";
import { addressOf, findFile } from "../core/links.ts";
import { showAccess } from "./access.ts";
import { showAgents } from "./agents.ts";
import { showChats } from "./chats.ts";
import { Attached, showFiles, showPictures, type ShownFile } from "./files.ts";
import { showLimits } from "./limits.ts";
import { loaded, progress, voiceProgress } from "./loading.ts";
import { Microphone } from "./microphone.ts";
import { showModels } from "./models.ts";
import { Body, type Activity } from "./body.ts";
import { voiceOf } from "./sound.ts";
import { Markdown, showTyped } from "./markdown.ts";
import { showProjects } from "./projects.ts";
import { Speech } from "./speech.ts";
import { ThinkingView } from "./thinking.ts";
import { showTodos } from "./todos.ts";
import { showVoice } from "./voice.ts";

declare global {
  interface Window {
    skinwalker: Bridge;
  }
}

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const { skinwalker } = window;
const chat = $("#chat");
const form = $<HTMLFormElement>("#say");
const input = $<HTMLTextAreaElement>("#say textarea");
const send = $<HTMLButtonElement>("#say [type=submit]");
const signIn = $("#sign-in");

const view = new CharacterView($("#stage"), { framing: "standing" });
view.lookAt("pointer");
/** Null until a body has loaded. */
let body: Body | null = null;

function bubble(kind: "user" | "character" | "problem", text = "", pictures: string[] = [], files: ShownFile[] = []): HTMLElement {
  const line = document.createElement("div");
  line.className = kind;
  if (kind === "user") showTyped(line, text);
  else line.textContent = text;
  if (files.length) line.prepend(showFiles(files));
  if (pictures.length) line.prepend(showPictures(pictures));
  chat.append(line);
  chat.scrollTop = chat.scrollHeight;
  return line;
}

/** A bubble for a reply, which can go on growing, with the thinking behind it above. */
function replyBubble(text = ""): { element: HTMLElement; markdown: Markdown; thinking: ThinkingView } {
  const thinking = new ThinkingView();
  chat.append(thinking.element);
  const element = bubble("character");
  const markdown = new Markdown(element, {
    find: (link) => findFile(link, tasks),
    async open(file) {
      const problem = await skinwalker.followTaskLink(addressOf(file));
      if (problem) bubble("problem", problem);
    },
  });
  if (text) markdown.add(text);
  return { element, markdown, thinking };
}

function showHistory(history: Message[]): void {
  for (const { from, text, pictures, files, thinking } of history) {
    const urlOf = (address: string) => `/files/${address}`;
    if (from === "user") bubble(from, text, pictures?.map(urlOf), files?.map((one) => ({ ...one, url: urlOf(one.file) })));
    else {
      const reply = replyBubble(text);
      reply.markdown.done();
      if (thinking) reply.thinking.show(thinking);
    }
  }
  chat.scrollTop = chat.scrollHeight;
}

/** Whether the newest message is in sight. Someone who scrolled up is reading, so leave them there. */
let following = true;
chat.onscroll = () => (following = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 40);
const follow = () => following && (chat.scrollTop = chat.scrollHeight);
// The chat can get shorter too.
new ResizeObserver(follow).observe(chat);

let line: ReturnType<typeof replyBubble> | null = null;
const speech = new Speech(
  {
    text(more) {
      line ??= replyBubble();
      line.markdown.add(more);
      follow();
    },
    mood: (name) => body && view.setExpression(name),
    gesture: (name) => body?.gesture(name),
    mouth: (visemes) => body && view.setVisemes(visemes),
    play: voiceOf(view),
  },
  () => document.hidden,
);
skinwalker.onPart((part) => speech.add(part));
skinwalker.onThinking((thinking) => {
  line?.thinking.show(thinking);
  follow();
});
skinwalker.onHush(() => speech.finish());
document.addEventListener("visibilitychange", () => speech.carryOn());

let waiting = false;
let microphone: Microphone | null = null;
let saying: Promise<unknown> = Promise.resolve();
let typedAt = -Infinity;
let talkedAt = -Infinity;
let reply: "none" | "coming" | "started" = "none";
const attached = new Attached(input, () => !form.hidden && !document.querySelector(".screen:not([hidden]), #chats:not([hidden])"), (problem) => bubble("problem", problem));
input.oninput = () => (typedAt = performance.now());

function activity(now: number): Activity {
  // Words can arrive in bursts. A short gap isn't a pause to think.
  if (now - talkedAt < 700) return "talking";
  if (waiting) return "thinking";
  // Talking to the character is another way to write.
  return microphone?.hearing || (input.value && now - typedAt < 5000) ? "typing" : "idle";
}

/** Whether the button stops the character, instead of sending a message. */
const canStop = (): boolean => waiting || (speech.audible && !input.value.trim() && attached.empty);

/** Notice when a reply starts and ends. */
function followReply(now: number): void {
  if (speech.talking) talkedAt = now;
  if (reply === "coming" && speech.talking) {
    reply = "started";
    body?.moment("reply_started");
  } else if (reply === "started" && !waiting && !speech.talking) {
    reply = "none";
    body?.moment("reply_finished");
  }
}

let last = performance.now();
requestAnimationFrame(function frame(now) {
  const seconds = (now - last) / 1000;
  followReply(now);
  speech.update(seconds);
  if (!waiting && !speech.talking) {
    line?.markdown.done();
    follow();
  }
  body?.update(activity(now), seconds);
  microphone?.update();
  const label = canStop() ? "Stop" : "Send";
  if (send.textContent !== label) send.textContent = label;
  last = now;
  requestAnimationFrame(frame);
});

form.onsubmit = (event) => {
  event.preventDefault();
  if (canStop()) {
    // Cut short, so there is no end of a reply to notice.
    reply = "none";
    speech.finish();
    return void skinwalker.stop();
  }
  const text = input.value.trim();
  if (!text && attached.empty) return;
  input.value = "";
  void say(text);
};

/** Send a message, with the files that wait for one, and see the reply through. */
async function say(text: string): Promise<void> {
  // Nothing else may be sent while they are being read.
  waiting = true;
  const { pictures, files } = await attached.take();
  waiting = false;
  if (!text && !pictures.length && !files.length) return;
  speech.finish();
  line?.markdown.done();
  bubble("user", text, pictures.map(({ url }) => url), files);
  body?.moment("message_sent");
  return listen(skinwalker.say(text, pictures.map(({ bytes }) => bytes), files.map(({ sent }) => sent)));
}

/** Whether something came up that the character should speak up about. */
let pressing = false;
/** Wait for a quiet moment, rather than talk over someone. */
function speakUp(): void {
  // Nothing is drawn while the page is hidden, so the end of a reply went by unnoticed.
  if (document.hidden && !waiting && !speech.talking) reply = "none";
  const quiet = !waiting && !speech.talking && !speech.audible && reply === "none" && !input.value.trim() && attached.empty && !microphone?.hearing;
  if (!pressing || !quiet || form.hidden) return;
  pressing = false;
  void listen(skinwalker.tellNews());
}
setInterval(speakUp, 1000);

async function listen(answer: Promise<string | null>): Promise<void> {
  line = replyBubble();
  waiting = true;
  reply = "coming";
  saying = answer;
  const problem = await answer;
  waiting = false;
  void showLimits();
  if (!speech.talking && line.markdown.empty) {
    // The last words can still be on their way, and they need a bubble that is on the page.
    line.element.remove();
    line.thinking.element.remove();
    line = null;
  }
  if (problem) {
    reply = "none";
    bubble("problem", problem);
    body?.moment("problem");
  }
}

/** Carry out a change to the chats, and put the open chat on screen if it is another one now. */
async function change(work: Promise<Shown>): Promise<void> {
  const { problem, history } = await work;
  if (history) {
    // The end of a reply that was cut short still belongs to the old chat.
    await saying;
    reply = "none";
    speech.finish();
    line = null;
    chat.replaceChildren();
    showHistory(history);
    input.focus();
  }
  if (problem) bubble("problem", problem);
}

input.onkeydown = (event) => {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  if (!waiting) form.requestSubmit();
};

/** Show what depends on the user's plan. */
function signedIn(): void {
  void showModels();
  void showLimits();
  // Limits reset, and other apps on the same plan use them too.
  setInterval(showLimits, 5 * 60_000);
}

signIn.querySelector("button")!.onclick = async () => {
  const problem = await skinwalker.signIn();
  if (problem) return void bubble("problem", problem);
  signIn.hidden = true;
  form.hidden = false;
  input.focus();
  signedIn();
};

const state = await skinwalker.state();
progress("brain", state.signedIn ? "Connected" : "Not signed in");
progress("body", state.character ? "Loading…" : "No character");
voiceProgress(state.voice);
skinwalker.onVoice(voiceProgress);
showVoice(state.voice, (problem) => bubble("problem", problem));
showAccess(state.access, state.character?.name ?? "The assistant");
let access = state.access;
skinwalker.onAccess((changed) => {
  const moment = requestMoment(access, changed);
  access = changed;
  if (moment) body?.moment(moment);
});
showAgents(state.agents, state.character?.name ?? "The assistant");
let { tasks } = state.agents;
skinwalker.onAgents((agents) => {
  const moment = taskMoment(tasks, agents.tasks);
  ({ tasks } = agents);
  if (moment) body?.moment(moment);
});
showTodos(state.todos, state.character?.name ?? "The assistant", (moment) => body?.moment(moment));
skinwalker.onPressing((now) => {
  pressing = now;
  // A hidden page's timers can be a minute late.
  speakUp();
});
({ pressing } = state);
showHistory(state.history);
for (const problem of state.problems) bubble("problem", problem);
if (state.character) {
  document.title = state.character.name;
  input.placeholder = `Talk to ${state.character.name}`;
  signIn.hidden = state.signedIn;
  form.hidden = !state.signedIn;
  if (state.signedIn) signedIn();
  const chatBar = showChats(state.chats, change);
  showProjects(state.projects, state.chats, state.character.name, chatBar);
  microphone = new Microphone(state.microphone, {
    name: state.character.name,
    busy: () => waiting || speech.audible,
    said(text) {
      // A message that was sent in the meantime comes first.
      if (waiting || form.hidden) input.value = `${input.value} ${text}`.trim();
      else void say(text);
    },
    report: (problem) => bubble("problem", problem),
  });
  try {
    if (await view.load(state.character.url)) {
      body = new Body(view, state.character.animations);
      view.on("touch", ({ region }) => body?.moment("touched", region));
      progress("body", "Ready");
      await loaded();
      body.moment("opened");
    }
    document.body.dataset.ready = "";
  } catch (error) {
    bubble("problem", `The 3D body didn't load. ${(error as Error).message}`);
  }
}
// Without a body there is still a chat, or a problem to read.
void loaded();
