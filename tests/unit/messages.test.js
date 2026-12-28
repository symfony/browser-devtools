import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { EMBED_FRAME_NAME, MSG } from '../../src/shared/messages.js';
import { TOKEN_PATTERN } from '../../src/shared/validation.js';

// Content scripts cannot import modules: profiler-frame.js repeats the name.
test('the profiler frame content script uses the shared embed frame name', async () => {
  const script = await readFile(new URL('../../src/content/profiler-frame.js', import.meta.url), 'utf8');
  // Once to recognize its frame, once as the source of its messages.
  assert.deepEqual(script.match(/'symfony-[a-z-]+'/g), Array(2).fill(`'${EMBED_FRAME_NAME}'`));
});

test('content scripts ask for their site settings with the shared message type', async () => {
  for (const name of ['hide-toolbar.js', 'profiler-frame.js']) {
    const script = await readFile(new URL(`../../src/content/${name}`, import.meta.url), 'utf8');
    const types = [...script.matchAll(/sendMessage\(\{ type: '([^']+)'/g)].map((match) => match[1]);
    assert.deepEqual(types, [MSG.SITE_GET], name);
  }
});

test('the profiler frame reads tokens with the shared token pattern', async () => {
  const script = await readFile(new URL('../../src/content/profiler-frame.js', import.meta.url), 'utf8');
  assert.deepEqual(
    [...script.matchAll(/_profiler\\\/\(([^)]+)\)/g)].map((match) => match[1]),
    [TOKEN_PATTERN],
  );
});
