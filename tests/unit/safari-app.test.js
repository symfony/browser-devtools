import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from '../../scripts/build.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PROJECT = path.join(ROOT, 'platforms/safari-app/Symfony Dev Tools.xcodeproj/project.xcproj');

let out;
after(() => out && rm(out, { recursive: true, force: true }));

// The Xcode project lists each top-level entry of dist/safari: anything added
// to the package must be added there too, or the Safari app would miss it.
test('the Safari app embeds every top-level entry of the Safari package', async () => {
  out = await mkdtemp(path.join(tmpdir(), 'browser-devtools-safari-'));
  const packaged = (await readdir(await build('safari', { out }))).sort();
  const project = await readFile(PROJECT, 'utf8');
  const embedded = [...project.matchAll(/"path": "\.\.\/\.\.\/\.\.\/dist\/safari\/([^"]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual(embedded, packaged);
});
