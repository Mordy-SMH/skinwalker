import type { VoiceStatus } from "../main/voice.ts";

const { skinwalker } = window;
const button = document.querySelector<HTMLButtonElement>("#voice")!;
const LABELS: Record<VoiceStatus["state"], string> = { off: "Voice off", starting: "Voice starting…", on: "Voice on" };

/** Show the button that turns the voice on and off, and keep it up to date. */
export function showVoice(voice: VoiceStatus, report: (problem: string) => void): void {
  let reported = "";
  const draw = ({ state, problem = "" }: VoiceStatus) => {
    button.textContent = LABELS[state];
    button.ariaPressed = String(state !== "off");
    button.onclick = () => {
      reported = "";
      void skinwalker.useVoice(state === "off");
    };
    // The same thing can go wrong with every line, so say it once.
    if (problem && problem !== reported) report((reported = problem));
  };
  draw(voice);
  skinwalker.onVoice(draw);
}
