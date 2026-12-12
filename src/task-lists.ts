import type { MarkdownIt } from "markdown-it";

/**
 * Task lists (session 96): a list item that starts `[ ] ` or `[x] ` shows a box,
 * ☐ or ☑, in place of the marker. Read-only: the box is a text glyph in a span,
 * never an `<input>`, so it survives the import sanitizer (which drops `input`)
 * and reads as a box in plain text, excerpts and other clients alike.
 */
const MARKER = /^\[([ xX])\] /;

export function taskListPlugin(md: MarkdownIt): void {
  md.core.ruler.after("inline", "task_lists", (state) => {
    const tokens = state.tokens;
    for (let i = 2; i < tokens.length; i++) {
      const inline = tokens[i];
      // An item's first paragraph: list_item_open, paragraph_open, inline.
      if (inline.type !== "inline" || tokens[i - 1].type !== "paragraph_open" || tokens[i - 2].type !== "list_item_open") continue;
      const first = inline.children?.[0];
      const match = first?.type === "text" ? MARKER.exec(first.content) : null;
      if (!first || !match) continue;
      first.content = first.content.slice(match[0].length);
      const box = new state.Token("task_box", "span", 0);
      box.meta = { done: match[1] !== " " };
      inline.children!.unshift(box);
      tokens[i - 2].attrJoin("class", "task");
    }
  });
  md.renderer.rules.task_box = (tokens, idx) =>
    `<span class="task-box">${tokens[idx].meta?.done ? "☑" : "☐"}</span> `;
}
