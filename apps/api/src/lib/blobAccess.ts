/**
 * Direct-to-Blob uploads are fail-closed.
 *
 * Evidence from the installed @vercel/blob SDK:
 * - `generateClientTokenFromReadWriteToken` signs only the options passed to it
 *   (pathname, allowedContentTypes, maximumSizeInBytes, validUntil, ...). The
 *   `access` option is NOT part of the signed payload: the browser supplies
 *   `access` on every put() call (`ClientCommonCreateBlobOptions.access` in
 *   client.d.ts, and client.js rejects client-side changes only for options
 *   encoded in the token).
 * - `head()` returns size/contentType/etag/uploadedAt but not the object's
 *   access mode, so the server cannot verify after the fact that the object
 *   is private.
 *
 * Because neither the client token nor a server-side check can establish that
 * an uploaded object is private, direct uploads stay disabled. Server-side
 * uploads (`put(..., { access: 'private' })`) remain available.
 */
export function directUploadBlockReason(options: {
  hasReadWriteToken: boolean;
  hasOidc: boolean;
}): string {
  if (!options.hasReadWriteToken && options.hasOidc) {
    return 'Direct uploads are disabled: OIDC-only credentials cannot mint client upload tokens (BLOB_READ_WRITE_TOKEN is required), and the upload access mode cannot be enforced. Use the server-side upload endpoints.';
  }
  return 'Direct uploads are disabled: the upload access mode cannot be constrained by the client token or verified server-side, so private storage cannot be guaranteed. Use the server-side upload endpoints.';
}
