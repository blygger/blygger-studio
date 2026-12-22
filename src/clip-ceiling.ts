/**
 * The largest clip this node can take (session 106). An upload is one request,
 * and the Worker refuses an upload body over `MEDIA_BODY_LIMIT` (50 MB unless
 * the operator sets it; every other write keeps `API_BODY_LIMIT`, 8 MB), so a
 * clip has to fit in that with its poster and the form around it. The clip
 * setting can be no larger, in whole megabytes: 49 at the default. A larger
 * video belongs on a video service, linked or embedded.
 */
import { POSTER_MAX_BYTES } from "./media-poster.ts";
import { securityLimit } from "./security-budgets.ts";

const MB = 1024 * 1024;
/** Room for the multipart form's boundaries and its other fields. */
export const MULTIPART_MARGIN = 64 * 1024;

/** A media upload's body limit, in bytes. */
export const mediaBodyLimit = (setting: string | undefined) => securityLimit(setting, 50 * MB);

/** The largest value the clip setting may hold, in MB, at least 1. */
export const clipMbCeiling = (setting: string | undefined) => Math.max(1, Math.floor((mediaBodyLimit(setting) - MULTIPART_MARGIN - POSTER_MAX_BYTES) / MB));
