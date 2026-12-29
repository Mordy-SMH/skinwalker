/** How a line starts that opens a code block. */
const FENCE = /^[\s>]*(`{3,}|~{3,})/;

/**
 * Make Markdown that is still being written look right already. Marks that have no
 * partner yet get one, and marks that could still become anything are left out.
 */
export function mend(text: string): string {
  if (inCode(text)) return text.replace(/\n[ \t]*[`~]+$/, "\n");
  const calm = text
    // A table grows by whole rows, and its first two are no table yet.
    .replace(/(^|\n)[ \t]*\|[^\n]*$/, "$1")
    .replace(/(^|(?<!\|[ \t]*)\n)[ \t]*\|[^\n]*\n[|:\-\s]*$/, "$1")
    // "-" can become a list, a rule, or a heading out of the line above.
    .replace(/(^|\n)[ \t]*(?:[-=*+#>`~: \t]+|\d+[.)]?)[ \t]*$/, "$1");
  const start = calm.lastIndexOf("\n") + 1;
  return withoutOpenMath(calm.slice(0, start)) ?? calm.slice(0, start) + mendLine(calm.slice(start));
}

/** Whether the text ends inside a code block. */
function inCode(text: string): boolean {
  let open = "";
  // The last line isn't complete, so it can't open or close anything yet.
  for (const line of text.split("\n").slice(0, -1)) {
    const fence = FENCE.exec(line)?.[1];
    if (!open) open = fence && !(fence[0] === "`" && line.trim().slice(fence.length).includes("`")) ? fence : "";
    else if (closes(line, open)) open = "";
  }
  return !!open;
}

/** Whether a line closes the code block that this fence opened. */
export function closes(line: string, fence: string): boolean {
  const mark = line.replace(/^[\s>]*/, "").trimEnd();
  return mark.length >= fence.length && [...mark].every((letter) => letter === fence[0]);
}

/** The text up to a formula on lines of its own that isn't complete, or null if there is none. */
function withoutOpenMath(lines: string): string | null {
  const paragraph = lines.lastIndexOf("\n\n") + 1;
  const open = /(^|\n)[ \t]*(?:\\\[(?![\s\S]*\\\])|\$\$(?![\s\S]*\$\$))[\s\S]*$/.exec(lines.slice(paragraph));
  return open && lines.slice(0, paragraph + open.index);
}

function mendLine(line: string): string {
  const open: string[] = [];
  const marks = /\\.|`+|\*+|~~/g;
  for (let match = marks.exec(line); match; match = marks.exec(line)) {
    const mark = match[0];
    const end = match.index + mark.length;
    if (mark === "\\(" || mark === "\\[") {
      const close = line.indexOf(mark === "\\(" ? "\\)" : "\\]", end);
      // Half a formula is an error.
      if (close < 0) return closeMarks(line.slice(0, match.index), open);
      marks.lastIndex = close + 2;
    } else if (mark[0] === "\\") continue;
    else if (mark[0] === "`") {
      const close = line.indexOf(mark, end);
      if (close >= 0) marks.lastIndex = close + mark.length;
      else if (end === line.length) return closeMarks(line.slice(0, match.index), open);
      else return closeMarks(line.trimEnd() + mark, open);
    } else {
      const before = line[match.index - 1] ?? " ";
      const after = line[end];
      if (open.at(-1) === mark && /\S/.test(before)) open.pop();
      else if (!after) return closeMarks(line.slice(0, match.index), open);
      else if (/\S/.test(after) && !/[\p{L}\p{N}]/u.test(before)) open.push(mark);
    }
  }
  return closeMarks(line.replace(/!?\[([^[\]]*)(\](\((?:task:[^()\n]*|[^()\s]*))?)?$/, "$1").replace(/\\$/, ""), open);
}

function closeMarks(line: string, open: string[]): string {
  if (!open.length) return line;
  const text = line.trimEnd();
  const mark = open.at(-1)!;
  // Nothing is between the marks yet.
  if (text.endsWith(mark)) return closeMarks(text.slice(0, -mark.length), open.slice(0, -1));
  return text + open.toReversed().join("");
}
