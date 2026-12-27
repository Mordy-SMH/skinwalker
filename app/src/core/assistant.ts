import type { Brain } from "./brain.ts";
import { CueReader, gestureTag, moodTag, type Piece } from "./cues.ts";
import type { Memory } from "./memory.ts";
import type { Tool, Toolbox, ToolResult } from "./tools.ts";

export interface Character {
  name: string;
  /** Who they are and how they talk. */
  persona: string;
  /** The expressions their body can make. */
  moods: string[];
  /** The gestures their body can make. */
  gestures: string[];
}

/** Characters of chat before the brain starts afresh, and how many it then picks up from. */
const FULL = 60_000;
const CARRIED_OVER = 20_000;

/** Ties the parts together: brain, memory and toolboxes on one side, whoever shows the character on the other. */
export class Assistant {
  private used = Infinity;
  private busy = false;
  private readonly toolboxes: Toolbox[];
  private readonly owners = new Map<string, Toolbox>();
  private readonly tools: Tool[];

  constructor(
    private readonly brain: Brain,
    private readonly memory: Memory,
    private readonly character: Character,
    toolboxes: Toolbox[] = [],
    private readonly now: () => Date = () => new Date(),
  ) {
    this.toolboxes = [memory, ...toolboxes];
    this.tools = this.toolboxes.flatMap((box) => box.tools);
    for (const box of this.toolboxes)
      for (const { name } of box.tools) {
        if (this.owners.has(name)) throw new Error(`Two tools are called "${name}".`);
        this.owners.set(name, box);
      }
  }

  /** Say something to the character. Their reply arrives through `show`, piece by piece. */
  async say(text: string, show: (piece: Piece) => void): Promise<void> {
    if (this.busy) throw new Error("The last reply isn't finished yet.");
    this.busy = true;
    let reply = "";
    try {
      if (this.used > FULL) await this.begin();
      this.memory.add({ from: "user", text });
      const { moods, gestures } = this.character;
      const cues = new CueReader(moods, gestures, (piece) => {
        if (piece.type === "text") reply += piece.text;
        show(piece);
      });
      const news = this.toolboxes.flatMap((box) => box.news?.() ?? []).map((one) => `<app>${one}</app>\n`);
      await this.brain.reply(`<now>${this.now().toString()}</now>\n${news.join("")}${text}`, (chunk) => cues.push(chunk));
      cues.end();
    } catch (error) {
      // The brain may have lost its place, so the next message starts from what is on file.
      this.used = Infinity;
      throw error;
    } finally {
      if (reply.trim()) this.memory.add({ from: "character", text: reply.trim() });
      this.used += text.length + reply.length;
      this.busy = false;
    }
  }

  /** Start the next message in a new conversation that picks up from memory, such as after changing model. */
  refresh(): void {
    this.used = Infinity;
  }

  stop(): Promise<void> {
    return this.brain.stop();
  }

  private async begin(): Promise<void> {
    const history = this.memory.recent(CARRIED_OVER);
    await this.brain.begin({
      instructions: this.instructions(),
      tools: this.tools,
      history,
      callTool: (name, args) => this.callTool(name, args),
    });
    this.used = history.reduce((sum, message) => sum + message.text.length, 0);
  }

  private async callTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const box = this.owners.get(name);
    if (!box) return { ok: false, text: `There is no tool called ${name}.` };
    const result = await box.call(name, args);
    this.used += result.text.length;
    return result;
  }

  private instructions(): string {
    const { name, persona, moods, gestures } = this.character;
    const { facts } = this.memory;
    return [
      persona,
      `You are ${name}, and you live on the user's Windows PC as a 3D character they can see. ` +
        "Talk like a person in the room: usually one to three short sentences, no headings, lists or stage directions.",
      `Show feeling with your face. Start every reply with one of these tags, and add another where your mood changes: ${moods.map(moodTag).join(" ")}. The user sees the face, not the tag.`,
      ...(gestures.length
        ? [`You can also move: ${gestures.map(gestureTag).join(" ")}. Put the tag where the movement should start. Use one when it fits, never more than one in a reply, and often none.`]
        : []),
      "You can act only through your tools. Never say you did something unless its tool said it worked, and never pretend to see what is on the PC.",
      ...this.toolboxes.flatMap((box) => box.about?.() ?? []),
      "Each message starts with the current time, and sometimes news from the app. Only mention the time when it matters.",
      facts.length
        ? `What you remember:\n${facts.map((fact) => `- ${fact}`).join("\n")}`
        : "You don't know the user yet. Remember what you learn about them.",
    ].join("\n\n");
  }
}
