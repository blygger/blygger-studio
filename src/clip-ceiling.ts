/**
 * The largest clip this node can take (session 106). An upload is one request,
 * and the Worker refuses a request body over `API_BODY_LIMIT` (8 MB unless the
 * operator raises it), so a clip has to fit in that with its poster and the
 * form around it. The clip setting can be no larger, in whole megabytes: 7 at
 * the default limit. A larger video belongs on a video service, linked or
 * embedded.
 */
import { POSTER_MAX_BYTES } from "./media-poster.ts";
import { securityLimit } from "./security-budgets.ts";

const MB = 1024 * 1024;
/** Room for the multipart form's boundaries and its other fields. */
export const MULTIPART_MARGIN = 64 * 1024;

/** The request body limit, in bytes. */
export const bodyLimit = (apiBodyLimit: string | undefined) => securityLimit(apiBodyLimit, 8 * MB);

/** The largest value the clip setting may hold, in MB, at least 1. */
export const clipMbCeiling = (apiBodyLimit: string | undefined) => Math.max(1, Math.floor((bodyLimit(apiBodyLimit) - MULTIPART_MARGIN - POSTER_MAX_BYTES) / MB));
