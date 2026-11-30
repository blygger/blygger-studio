// Cards for typed data blocks on public pages. Presentation only, done in the
// browser by EMBED_SCRIPT (src/embeds.ts), for the same reasons embeds are:
// content_html, item JSON and feed.xml stay exactly as published, every
// version ever published (pins included) gets the same treatment, and with
// scripts off the block stays a code block.
//
// A typed data block is a fenced code block whose info string names a type
// other than a JSON-ish or programming one, and whose body parses as one JSON
// object:
//
//   ```claim
//   { "claim": "…", "probability": 0.7, "resolves_by": "2027-01-01" }
//   ```
//
// Nothing here knows any particular type. The card shows:
//  - the type, as its label;
//  - a headline: `display.title` if the block gives one, else a top-level
//    string field named like the type (`claim` in a claim block), if any;
//  - rows: `display.fields` ([[label, value], …]) if given, else the
//    top-level scalar fields (and arrays of scalars) in their own order;
//  - a link: `display.link`, https only;
//  - the published block itself, folded underneath, so the data stays
//    selectable, copyable and findable.
//
// `display` is a convention a block may follow, not a requirement: a block
// without it still gets a card. Every value is set as text, never HTML, and
// sizes are capped so a large blob cannot take over the page.
//
// Inline-script hazard: like EMBED_SCRIPT, this is a TS template literal
// emitted as JavaScript. Write no backslashes in it.
// test/inline-scripts.test.ts compiles it.

/**
 * `dataCardModel(type, text)` → `{ type, title, fields: [[label, value]],
 * link }` or null. Pure, and its own string so tests compile and run the exact
 * code the page runs.
 */
export const DATA_CARD_MODEL_JS = `
var DATA_CARD_SKIP = ["", "json", "jsonc", "json5", "jsonl", "ndjson", "geojson", "js", "javascript", "mjs", "cjs", "ts", "typescript", "jsx", "tsx", "text", "txt", "plain", "plaintext", "console", "shell", "sh", "bash", "zsh", "diff", "html", "xml", "css", "yaml", "yml", "toml"];
var DATA_CARD_MAX_TEXT = 20000;
var DATA_CARD_MAX_ROWS = 12;
var DATA_CARD_MAX_VALUE = 280;
function dataCardText(v) {
  var s = String(v);
  // A long unbroken token (a hash, a key) keeps its ends.
  if (s.length > 48 && s.indexOf(" ") < 0) s = s.slice(0, 20) + "…" + s.slice(-8);
  if (s.length > DATA_CARD_MAX_VALUE) s = s.slice(0, DATA_CARD_MAX_VALUE - 1) + "…";
  return s;
}
function dataCardScalar(v) {
  if (typeof v === "string") return v.trim() === "" ? null : dataCardText(v);
  if (typeof v === "number") return isFinite(v) ? String(v) : null;
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (Array.isArray(v) && v.length && v.length <= 20) {
    var parts = [];
    for (var i = 0; i < v.length; i++) {
      var t = typeof v[i];
      if (t !== "string" && t !== "number" && t !== "boolean") return null;
      parts.push(t === "boolean" ? (v[i] ? "yes" : "no") : String(v[i]));
    }
    return dataCardText(parts.join(", "));
  }
  return null;
}
function dataCardLabel(key) {
  return dataCardText(String(key).split("_").join(" "));
}
function dataCardModel(type, text) {
  type = String(type || "").toLowerCase();
  if (!/^[a-z][a-z0-9-]{0,39}$/.test(type) || DATA_CARD_SKIP.indexOf(type) >= 0) return null;
  if (typeof text !== "string" || text.length > DATA_CARD_MAX_TEXT) return null;
  var data;
  try { data = JSON.parse(text); } catch (e) { return null; }
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  var display = data.display && typeof data.display === "object" && !Array.isArray(data.display) ? data.display : null;
  var title = null;
  var titleKey = null;
  if (display && typeof display.title === "string" && display.title.trim()) title = dataCardText(display.title.trim());
  else if (typeof data[type] === "string" && data[type].trim()) { title = dataCardText(data[type].trim()); titleKey = type; }
  var fields = [];
  if (display && Array.isArray(display.fields)) {
    for (var i = 0; i < display.fields.length && fields.length < DATA_CARD_MAX_ROWS; i++) {
      var f = display.fields[i];
      if (!Array.isArray(f) || f.length !== 2 || typeof f[0] !== "string" || !f[0].trim()) continue;
      var dv = dataCardScalar(f[1]);
      if (dv !== null) fields.push([dataCardText(f[0].trim()), dv]);
    }
  } else {
    var keys = Object.keys(data);
    for (var k = 0; k < keys.length && fields.length < DATA_CARD_MAX_ROWS; k++) {
      if (keys[k] === "display" || keys[k] === titleKey) continue;
      var v = dataCardScalar(data[keys[k]]);
      if (v !== null) fields.push([dataCardLabel(keys[k]), v]);
    }
  }
  var link = null;
  if (display && typeof display.link === "string") {
    try {
      var u = new URL(display.link);
      if (u.protocol === "https:" && !u.username && !u.password) link = u.href;
    } catch (e) {}
  }
  if (!title && !fields.length) return null;
  return { type: type, title: title, fields: fields, link: link };
}
`;

/**
 * `dataCard(pre)` turns one published `<pre><code class="language-T">` into a
 * card in place, moving the original block into the card's fold. Needs the
 * model above in scope.
 */
export const DATA_CARD_JS = `
function dataCard(pre) {
  if (!pre || pre.tagName !== "PRE" || pre.closest(".data-card") || !pre.closest("article")) return;
  var code = pre.children.length === 1 ? pre.children[0] : null;
  if (!code || code.tagName !== "CODE") return;
  var m = /(?:^| )language-([A-Za-z0-9-]+)(?: |$)/.exec(code.className || "");
  if (!m) return;
  var model = dataCardModel(m[1], code.textContent || "");
  if (!model) return;
  var fig = document.createElement("figure");
  fig.className = "data-card";
  fig.setAttribute("data-type", model.type);
  var label = document.createElement("figcaption");
  label.className = "data-card-type";
  label.textContent = model.type;
  fig.appendChild(label);
  if (model.title) {
    var t = document.createElement("p");
    t.className = "data-card-title";
    t.textContent = model.title;
    fig.appendChild(t);
  }
  if (model.fields.length) {
    var dl = document.createElement("dl");
    dl.className = "data-card-fields";
    for (var i = 0; i < model.fields.length; i++) {
      var dt = document.createElement("dt");
      dt.textContent = model.fields[i][0];
      var dd = document.createElement("dd");
      dd.textContent = model.fields[i][1];
      dl.appendChild(dt);
      dl.appendChild(dd);
    }
    fig.appendChild(dl);
  }
  if (model.link) {
    var p = document.createElement("p");
    p.className = "data-card-link";
    var a = document.createElement("a");
    a.href = model.link;
    a.rel = "noopener noreferrer";
    a.textContent = model.link.replace(/^https:[/][/]/, "");
    p.appendChild(a);
    fig.appendChild(p);
  }
  var fold = document.createElement("details");
  fold.className = "data-card-source";
  var sum = document.createElement("summary");
  sum.textContent = "data";
  fold.appendChild(sum);
  pre.parentNode.replaceChild(fig, pre);
  // The published block itself, moved rather than copied.
  fold.appendChild(pre);
  fig.appendChild(fold);
}
`;

/** Appended to the public style.css. Theme tokens only, so every theme fits. */
export const DATA_CARD_CSS = `
/* A typed data block shown as a card (DATA_CARD_JS). */
.data-card {
  margin: 1rem 0; padding: 0.75rem 0.9rem; border: 1px solid var(--rule); border-radius: 2px;
  background: var(--paper-sunk);
}
.data-card .data-card-type {
  margin: 0 0 0.35rem; font: var(--apparatus); color: var(--ink-soft);
  text-transform: uppercase; letter-spacing: 0.06em;
}
.data-card .data-card-title { margin: 0 0 0.5rem; font-weight: 600; overflow-wrap: anywhere; }
.data-card .data-card-fields {
  display: grid; grid-template-columns: max-content 1fr; gap: 0.2rem 0.9rem; margin: 0;
}
.data-card .data-card-fields dt { font: var(--apparatus); color: var(--ink-soft); }
.data-card .data-card-fields dd { margin: 0; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.data-card .data-card-link { margin: 0.5rem 0 0; font: var(--apparatus); overflow-wrap: anywhere; }
.data-card .data-card-source { margin-top: 0.5rem; }
.data-card .data-card-source summary { font: var(--apparatus); color: var(--ink-soft); cursor: pointer; }
.data-card .data-card-source pre { margin: 0.4rem 0 0; }
@media (max-width: 30rem) {
  .data-card .data-card-fields { grid-template-columns: 1fr; gap: 0; }
  .data-card .data-card-fields dd { margin-bottom: 0.35rem; }
}
`;
