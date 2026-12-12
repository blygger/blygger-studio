import type { MarkdownIt } from "markdown-it";

/**
 * Author-sized images (spec 0.4 §16.10, decision #75; ROADMAP row 39): Pandoc's
 * attribute form right after an image, `![alt](url){width=33%}`, restricted to
 * `width` and `height`, each a bare integer (pixels) or a percentage. The
 * attributes are baked onto the `<img>`. Anything else in the braces (another
 * key, a unit, a class) leaves the whole form as literal text, as a client that
 * does not know it would show it. Nothing else from the attribute syntax.
 */
const FORM = /^\{\s*((?:width|height)=\d+%?(?:\s+(?:width|height)=\d+%?)*)\s*\}/;
const PAIR = /(width|height)=(\d+%?)/g;

/** The size an attribute block gives, or null when it is not the ruled form. */
export function parseImageSize(text: string): { length: number; width?: string; height?: string } | null {
  const match = FORM.exec(text);
  if (!match) return null;
  const size: { length: number; width?: string; height?: string } = { length: match[0].length };
  for (const [, key, value] of match[1].matchAll(PAIR)) {
    if (size[key as "width" | "height"] !== undefined) return null;
    if (value === "0" || value === "0%") return null;
    size[key as "width" | "height"] = value;
  }
  return size;
}

export function imageSizePlugin(md: MarkdownIt): void {
  md.core.ruler.after("inline", "image_size", (state) => {
    for (const block of state.tokens) {
      const children = block.type === "inline" ? block.children : null;
      if (!children) continue;
      for (let i = 0; i < children.length - 1; i++) {
        const image = children[i], next = children[i + 1];
        if (image.type !== "image" || next.type !== "text") continue;
        const size = parseImageSize(next.content);
        if (!size) continue;
        if (size.width) image.attrSet("width", size.width);
        if (size.height) image.attrSet("height", size.height);
        next.content = next.content.slice(size.length);
      }
    }
  });
}
