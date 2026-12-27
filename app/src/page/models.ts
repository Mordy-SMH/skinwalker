import type { Models } from "../bridge.ts";

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const { skinwalker } = window;
const model = $<HTMLSelectElement>("#model");
const effort = $<HTMLSelectElement>("#effort");

function draw(models: Models | null): void {
  $("#models").hidden = !models;
  if (!models) return;
  const chosen = models.list.find((one) => one.id === models.model)!;
  model.replaceChildren(
    ...models.list.map((one) => new Option(one.isDefault ? `${one.name} (default)` : one.name, one.id)),
  );
  model.value = models.model;
  effort.replaceChildren(...chosen.efforts.map((one) => new Option(`${one} effort`, one)));
  effort.value = models.effort;
}

model.onchange = effort.onchange = async () => draw(await skinwalker.useModel(model.value, effort.value));

export async function showModels(): Promise<void> {
  draw(await skinwalker.models());
}
