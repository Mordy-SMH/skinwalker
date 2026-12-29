import type { Question, Task } from "./tasks.ts";

/** The question that an agent waits for the user to answer. */
export function waiting({ state, questions }: Task): Question | undefined {
  return state === "working" ? questions.find(({ answer, by }) => answer === undefined && by === "user") : undefined;
}
