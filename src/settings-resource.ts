// The settings resource as GET and PATCH /api/settings return it: the stored
// settings, plus read-only members the Studio needs to present them.
import { settingsFields, SettingsSchema } from './contract/settings.ts';
import { feedOrderChoices } from "./feeds/available.ts";
import { clipMbCeiling } from "./clip-ceiling.ts";
import { settingDefaults } from "./model.ts";
import type { Settings } from "./types.ts";

export function settingsResource(settings: Settings, mediaBodyLimit: string | undefined) {
  const ceiling = clipMbCeiling(mediaBodyLimit);
  const { setup: _setup, update_notice_ack: _ack, discover_seen_at: _seen, setup_seen_version: _version, extensions: _extensions, ...defaults } = settingDefaults(settings.site_url);
  return SettingsSchema.parse({
    ...settingsFields(settings as unknown as Record<string, unknown>),
    // The clip setting as it applies: never above what one upload can carry.
    videoClipMb: Math.min(settings.video_clip_mb, ceiling),
    videoClipMbCeiling: ceiling,
    feedOrders: feedOrderChoices(settings.extensions),
    // What "reset to default" restores (setup wizard). site_title's default is
    // derived from the address: the Studio shows the derived title and stores
    // "" when that is what is chosen, so it stays derived if the address moves.
    defaults: settingsFields(defaults),
  });
}
