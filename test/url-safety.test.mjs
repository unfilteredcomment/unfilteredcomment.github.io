import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeExternalUrl } from '../url-safety.mjs';

test('external discussion links allow only absolute HTTP(S) URLs without credentials', () => {
  assert.equal(safeExternalUrl('https://example.com/story'), 'https://example.com/story');
  assert.equal(safeExternalUrl('http://example.com/story'), 'http://example.com/story');
  for (const value of [
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    '//example.com/story',
    'https://user:password@example.com/story',
    'not a URL',
    null
  ]) {
    assert.equal(safeExternalUrl(value), null, `expected ${String(value)} to be rejected`);
  }
});
