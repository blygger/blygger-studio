import { z } from "@hono/zod-openapi";

export const ItemRevisionSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

export const ItemRowSchema = z.object({
  id: z.string(),
  revision: ItemRevisionSchema,
  kind: z.enum(["fragment", "thread", "withdrawn"]),
  status: z.enum(["draft", "public", "private", "withdrawn"]),
  created: z.string(),
  updated: z.string(),
  version: z.number(),
  content_md: z.string(),
  dirty: z.number(),
  tk_provenance_json: z.string().nullable(),
  /** Studio-private: what each record was written for (migration 0073, src/tk-records.ts). Never on a resource. */
  tk_records_json: z.string().nullable(),
  /** Server-written private taint (migration 0065): 1 while the working copy holds text drawn from a private snapshot. */
  private_taint: z.number(),
  show_responses: z.number(),
  responses_override: z.number().nullable(),
  highlight_override: z.number().nullable(),
  stub_of: z.string().nullable(),
  forked_from: z.string().nullable(),
  fork_cite: z.string().nullable(),
  tangled_from: z.string().nullable(),
  /** Merges waiting for the next publish (migration 0076, spec §16.17): working-copy state, masked like the text. */
  merge_pending_json: z.string().nullable(),
}).openapi("ItemRow");

export const VersionRowSchema = z.object({
  kind: z.enum(["fragment", "thread", "withdrawn"]).nullable(),
  item_id: z.string(),
  version: z.number(),
  content_md: z.string(),
  content_html: z.string(),
  content_hash: z.string(),
  published_at: z.string(),
  note: z.string().nullable(),
  transclusions: z.string().nullable(),
  pinned: z.number(),
  pinned_at: z.string().nullable(),
  generated_json: z.string().nullable(),
  stub_of: z.string().nullable(),
  stub_cite: z.string().nullable(),
  note_generated: z.number(),
  links_json: z.string().nullable(),
  /** Migration 0076 (spec §16.17): the changelog entry's `merged_from`, and an endcap's `merged_into`. */
  merged_from_json: z.string().nullable(),
  merged_into_json: z.string().nullable(),
}).openapi("VersionRow");

export const MediaRowSchema = z.object({
  id: z.string(),
  item_id: z.string().nullable(),
  r2_key: z.string(),
  mime: z.string(),
  alt: z.string().nullable(),
  created: z.string(),
  inline: z.number(),
}).openapi("MediaRow");

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "a #rrggbb colour");
/** An author-defined palette: the same nine values as a preset theme. Colours only. */
export const CustomThemeSchema = z.object({
  dark: z.boolean(),
  page: hexColor,
  paper: hexColor,
  ink: hexColor,
  inkSoft: hexColor,
  rule: hexColor,
  pencil: hexColor,
  genBg: hexColor,
  genRule: hexColor,
}).strict().openapi("CustomTheme");
