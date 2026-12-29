import { CharacterView } from "../../../character-renderer/src";
import type { DesktopBridge } from "../bridge.ts";
import { Body, type Activity } from "./body.ts";
import { voiceOf } from "./sound.ts";
import { Speech } from "./speech.ts";
import { showAside } from "./aside.ts";

declare global {
  interface Window {
    desktop: DesktopBridge;
  }
}

/** Frames per second. The character is always on screen, so they get fewer while nothing is going on. */
const BUSY = 60;
const IDLE = 30;
/** Pixels the mouse can move during a click before it is a drag. */
const SLACK = 5;

const { desktop } = window;
const stage = document.querySelector<HTMLElement>("#stage")!;
const view = new CharacterView(stage, { framing: "standing" });
// Frames are drawn below, at their own pace.
view.pause();
view.lookAt("pointer");

const { url, animations } = await desktop.character();
await view.load(url);
const body = new Body(view, animations);

const aside = showAside(desktop);
const speech = new Speech(
  {
    text: (more) => aside.add(more),
    mood: (name) => view.setExpression(name),
    gesture: (name) => body.gesture(name),
    mouth: (visemes) => view.setVisemes(visemes),
    // This page is muted. The chat plays the same sounds, even when it is closed, and the mouth here follows its own copy.
    play: voiceOf(view),
  },
  () => document.hidden,
);
desktop.onPart((part) => speech.add(part));
desktop.onHush(() => speech.finish());
document.addEventListener("visibilitychange", () => speech.carryOn());
let waiting = false;
desktop.onWaiting((now) => (waiting = now));

let mouse = { x: -1, y: -1 };
desktop.onMouse((now) => {
  mouse = now;
  view.pointAt(now.x, now.y);
});

/** Where the mouse went down, on the screen and in the window. */
let press: { x: number; y: number; grip: { x: number; y: number }; dragging: boolean } | null = null;
stage.onpointerdown = (event) => {
  if (event.button !== 0) return;
  press = { x: event.screenX, y: event.screenY, grip: { x: event.clientX, y: event.clientY }, dragging: false };
  stage.setPointerCapture(event.pointerId);
};
stage.onpointermove = (event) => {
  if (!press) return;
  press.dragging ||= Math.hypot(event.screenX - press.x, event.screenY - press.y) > SLACK;
  if (press.dragging) desktop.drag(press.grip);
};
const release = (clicked: boolean) => {
  if (press?.dragging) desktop.drop();
  else if (press && clicked) desktop.openChat();
  press = null;
};
stage.onpointerup = (event) => event.button === 0 && release(true);
stage.onpointercancel = () => release(false);
stage.oncontextmenu = (event) => {
  event.preventDefault();
  desktop.showMenu();
};

let over = false;
let talkedAt = -Infinity;
function activity(now: number): Activity {
  if (speech.talking) talkedAt = now;
  // Words can arrive in bursts. A short gap isn't a pause to think.
  if (now - talkedAt < 700) return "talking";
  return waiting ? "thinking" : "idle";
}

let last = performance.now();
requestAnimationFrame(function frame(now) {
  requestAnimationFrame(frame);
  const doing = activity(now);
  // Screens don't refresh at exact intervals, so a frame may come a little early.
  if (now - last < 1000 / (doing !== "idle" || over ? BUSY : IDLE) - 4) return;
  const seconds = Math.min((now - last) / 1000, 0.1);
  last = now;
  speech.update(seconds);
  body.update(doing, seconds);
  view.render(seconds);
  // They move, so this can change while the mouse is still.
  const isOver = !!press || aside.isAt(mouse) || view.isDrawnAt(mouse.x, mouse.y);
  if (isOver !== over) desktop.over((over = isOver));
});

body.moment("opened");
desktop.ready();
