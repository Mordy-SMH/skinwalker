import hljs from "highlight.js/lib/common";
import dos from "highlight.js/lib/languages/dos";
import powershell from "highlight.js/lib/languages/powershell";
import katex from "katex";
import "katex/dist/katex.min.css";
import { Marked, type MarkedToken, type Token, type Tokens, type TokenizerAndRendererExtension } from "marked";
import { mend } from "../core/markdown.ts";

hljs.registerLanguage("powershell", powershell);
hljs.registerLanguage("dos", dos);

/** A formula. Dollar signs count only in pairs, because one is often just money. */
const formula = (name: string, level: "block" | "inline", rule: RegExp, start: RegExp): TokenizerAndRendererExtension => ({
  name,
  level,
  start: (text) => {
    const at = text.search(start);
    return at < 0 ? undefined : at;
  },
  tokenizer(text) {
    const match = rule.exec(text);
    if (!match) return undefined;
    const display = !match[0].trimStart().startsWith("\\(");
    return { type: "formula", raw: match[0], text: match.slice(1).find((one) => one !== undefined)!.trim(), display };
  },
});

const marked = new Marked({
  gfm: true,
  breaks: true,
  extensions: [
    formula(
      "formulaBlock",
      "block",
      /^[ \t]*(?:\\\[((?:(?!\n\s*\n)[\s\S])+?)\\\]|\$\$((?:(?!\n\s*\n)[\s\S])+?)\$\$)[ \t]*(?:\n|$)/,
      /\n[ \t]*(?:\\\[|\$\$)/,
    ),
    formula("formulaInline", "inline", /^(?:\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]|\$\$([^$]+?)\$\$)/, /\\\(|\\\[|\$\$/),
  ],
});

/** A message that is shown as Markdown while it grows. */
export class Markdown {
  private text = "";
  private growing = false;
  private shown: { raw: string; node: Node }[] = [];

  constructor(
    private readonly element: HTMLElement,
    /** Called with the link to an agent's file that was clicked. */
    follow: (link: string) => void,
  ) {
    element.addEventListener("click", (event) => {
      const link = (event.target as Element).closest("a.file");
      if (!link) return;
      event.preventDefault();
      follow(link.getAttribute("href")!);
    });
  }

  get empty(): boolean {
    return !this.text;
  }

  add(more: string): void {
    this.text = (this.text + more).trimStart();
    this.growing = true;
    this.draw(mend(this.text));
  }

  /** The message is complete, for now. */
  done(): void {
    if (!this.growing) return;
    this.growing = false;
    this.draw(this.text);
  }

  /** Draws only the blocks that changed, so what is above stays as it is, selections included. */
  private draw(text: string): void {
    const blocks = marked.lexer(text).filter(({ type }) => type !== "space" && type !== "def");
    let same = 0;
    while (same < blocks.length && this.shown[same]?.raw === blocks[same]!.raw) same++;
    for (const { node } of this.shown.splice(same)) node.parentNode?.removeChild(node);
    for (const block of blocks.slice(same)) {
      const node = nodeOf(block);
      this.element.append(node);
      this.shown.push({ raw: block.raw, node });
    }
  }
}

/** Show what the user typed as they typed it. Only code blocks look different. */
export function showTyped(element: HTMLElement, text: string): void {
  let plain = "";
  const flush = () => {
    if (plain.trim()) element.append(make("p", plain.replace(/^\n+|\s+$/g, "")));
    plain = "";
  };
  for (const token of marked.lexer(text)) {
    if (token.type === "code" && token.codeBlockStyle !== "indented") {
      flush();
      element.append(nodeOf(token));
    } else plain += token.raw;
  }
  flush();
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, ...inside: (Node | string)[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.append(...inside);
  return element;
}

const nodesOf = (tokens: Token[] = []): Node[] => tokens.map(nodeOf);

/**
 * Builds the page's elements one by one. A reply can quote files and websites, so
 * nothing in it is ever read as HTML, and nothing is fetched to show it.
 */
function nodeOf(one: Token): Node {
  const token = one as MarkedToken;
  switch (token.type) {
    case "paragraph":
      return make("p", ...nodesOf(token.tokens));
    case "heading":
      return make(`h${token.depth as 1 | 2 | 3 | 4 | 5 | 6}`, ...nodesOf(token.tokens));
    case "blockquote":
      return make("blockquote", ...nodesOf(token.tokens));
    case "list": {
      const list = make(token.ordered ? "ol" : "ul", ...token.items.map((item) => make("li", ...nodesOf(item.tokens))));
      if (list instanceof HTMLOListElement) list.start = Number(token.start) || 1;
      return list;
    }
    case "checkbox": {
      const box = make("input");
      Object.assign(box, { type: "checkbox", checked: token.checked, disabled: true });
      return box;
    }
    case "table":
      return tableOf(token);
    case "code":
      return codeOf(token);
    case "hr":
      return make("hr");
    case "br":
      return make("br");
    case "strong":
    case "em":
    case "del":
      return make(token.type, ...nodesOf(token.tokens));
    case "codespan":
      return make("code", token.text);
    case "link":
      return linkOf(token.href, nodesOf(token.tokens));
    case "image":
      return linkOf(token.href, [new Text(token.text || token.href)]);
    case "escape":
      return new Text(token.text);
    case "html":
      return /^<br\s*\/?>\s*$/i.test(token.raw) ? make("br") : new Text(token.raw);
  }
  if (one.type === "formula") return formulaOf(one as Tokens.Generic);
  if ("tokens" in one && one.tokens) {
    const nodes = document.createElement("span");
    nodes.append(...nodesOf(one.tokens));
    return nodes;
  }
  return new Text(withEntities("text" in one ? one.text : one.raw));
}

/** Write out things like `&amp;`. */
function withEntities(text: string): string {
  return text.replace(/&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*);/gi, (entity) => {
    const reader = document.createElement("textarea");
    reader.innerHTML = entity;
    return reader.value;
  });
}

/** The main process opens it. The title shows where it really goes. */
function linkOf(href: string, inside: Node[]): Node {
  if (/^task:./i.test(href)) {
    const link = make("a", ...inside);
    Object.assign(link, { href, className: "file", title: readable(href.replace(/^task:[^/]*\/?/i, "")) || "All files of this task" });
    return link;
  }
  if (!/^https?:\/\//i.test(href) || !URL.canParse(href)) return make("span", ...inside);
  const link = make("a", ...inside);
  Object.assign(link, { href, title: href, target: "_blank", rel: "noreferrer" });
  return link;
}

function readable(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

function tableOf({ header, rows }: Tokens.Table): Node {
  const row = (cells: Tokens.TableCell[], tag: "th" | "td") =>
    make(
      "tr",
      ...cells.map(({ tokens, align }) => {
        const cell = make(tag, ...nodesOf(tokens));
        if (align) cell.style.textAlign = align;
        return cell;
      }),
    );
  const table = make("table", make("thead", row(header, "th")), make("tbody", ...rows.map((cells) => row(cells, "td"))));
  const frame = make("div", table);
  frame.className = "wide";
  return frame;
}

function codeOf({ text, lang = "" }: Tokens.Code): Node {
  const name = lang.trim().split(/\s/)[0]!;
  const code = make("code", text);
  // The highlighter escapes the code, and only adds spans for the colors.
  if (hljs.getLanguage(name)) code.innerHTML = hljs.highlight(text, { language: name, ignoreIllegals: true }).value;
  const copy = make("button", "Copy");
  copy.type = "button";
  copy.onclick = async () => {
    copy.textContent = await navigator.clipboard.writeText(text).then(
      () => "Copied",
      () => "Couldn't copy",
    );
    setTimeout(() => (copy.textContent = "Copy"), 1500);
  };
  const frame = make("div", make("header", make("span", name || "text"), copy), make("pre", code));
  frame.className = "code";
  return frame;
}

function formulaOf({ text, display }: Tokens.Generic): Node {
  const place = make("span");
  if (display) place.className = "wide";
  katex.render(text, place, { displayMode: display, throwOnError: false });
  return place;
}
