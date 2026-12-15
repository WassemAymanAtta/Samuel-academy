import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { directUploadBlockReason } from '../src/lib/blobAccess';

test('direct uploads are blocked even with a read-write token', () => {
  const reason = directUploadBlockReason({ hasReadWriteToken: true, hasOidc: false });
  assert.match(reason, /disabled/i);
  assert.match(reason, /access mode/i);
  assert.doesNotMatch(reason, /OIDC/);
});

test('OIDC-only configuration is rejected with a specific reason', () => {
  const reason = directUploadBlockReason({ hasReadWriteToken: false, hasOidc: true });
  assert.match(reason, /OIDC/);
  assert.match(reason, /BLOB_READ_WRITE_TOKEN/);
});

test('no credentials still returns a fail-closed reason', () => {
  assert.match(directUploadBlockReason({ hasReadWriteToken: false, hasOidc: false }), /disabled/i);
});

test('both direct-upload routes call the fail-closed guard', () => {
  const source = fs.readFileSync(path.join(process.cwd(), 'src/routes/uploads.ts'), 'utf8');
  const uses = source.match(/directUploadBlockReason\(/g) ?? [];
  // one call in the intent route, one in the complete route
  assert.equal(uses.length, 2);
  const intentIndex = source.indexOf("'/blob/intent'");
  const completeIndex = source.indexOf("'/blob/complete'");
  const firstUse = source.indexOf('directUploadBlockReason(');
  const secondUse = source.indexOf('directUploadBlockReason(', firstUse + 1);
  assert.ok(firstUse > intentIndex && firstUse < completeIndex);
  assert.ok(secondUse > completeIndex);
});
