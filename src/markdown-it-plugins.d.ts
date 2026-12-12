// The markdown-it project's own plugins ship no types (session 96).
declare module "markdown-it-sub" { import type { MarkdownIt } from "markdown-it"; const plugin: (md: MarkdownIt) => void; export default plugin; }
declare module "markdown-it-sup" { import type { MarkdownIt } from "markdown-it"; const plugin: (md: MarkdownIt) => void; export default plugin; }
declare module "markdown-it-mark" { import type { MarkdownIt } from "markdown-it"; const plugin: (md: MarkdownIt) => void; export default plugin; }
