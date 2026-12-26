/** The largest body of a route, in bytes. Every variant refuses more with a 413. */
export const BODY_LIMIT = 1024 * 1024
/** The largest upload: the file of 10 MB, and room for the rest of the form. */
export const UPLOAD_LIMIT = 11 * 1024 * 1024
export const FILE_LIMIT = 10 * 1024 * 1024
