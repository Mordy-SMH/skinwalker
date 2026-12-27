import { renameSync, writeFileSync } from "node:fs";

/** Save as JSON. Written beside the old file and swapped in, so a crash can't leave half a file. */
export function save(file: string, value: unknown): void {
  writeFileSync(`${file}.new`, JSON.stringify(value, null, 2));
  renameSync(`${file}.new`, file);
}
