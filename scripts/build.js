#!/usr/bin/env node

// Builds dist/<browser> from src/, then platforms/<browser>/ on top.
// A file in platforms/<browser>/ replaces the file at the same path in src/.
// The manifest is src/manifest.base.json merged with platforms/<browser>/manifest.json.
// Usage: node scripts/build.js [chrome|firefox|safari ...]

import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BROWSERS = ['chrome', 'firefox', 'safari'];
const MANIFESTS = ['manifest.base.json', 'manifest.json'];
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Objects merge deeply, arrays are concatenated without duplicates, anything else is replaced.
export function merge(base, overlay) {
  if (Array.isArray(base) && Array.isArray(overlay)) {
    return [...new Set([...base, ...overlay])];
  }
  if (isObject(base) && isObject(overlay)) {
    const out = { ...base };
    for (const [key, value] of Object.entries(overlay)) {
      out[key] = key in out ? merge(out[key], value) : value;
    }
    return out;
  }
  return overlay;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    throw new Error(`${path.relative(ROOT, file) || file}: ${error.message}`);
  }
}

// Files that document the sources but are not part of the extension.
function shipped(file) {
  const name = path.basename(file);
  return !MANIFESTS.includes(name) && name !== '.DS_Store' && path.extname(name) !== '.md';
}

export async function build(browser, { root = ROOT, out = path.join(root, 'dist') } = {}) {
  if (!BROWSERS.includes(browser)) {
    throw new Error(`Unknown browser: ${browser}. Expected ${BROWSERS.join(', ')}.`);
  }
  const src = path.join(root, 'src');
  const platform = path.join(root, 'platforms', browser);
  const dist = path.join(out, browser);

  // Read everything that can fail before touching dist/, so an error never
  // leaves a half-built package behind.
  const manifest = merge(
    await readJson(path.join(src, 'manifest.base.json')),
    await readJson(path.join(platform, 'manifest.json')),
  );
  manifest.version = (await readJson(path.join(root, 'package.json'))).version;

  await rm(dist, { recursive: true, force: true });
  await mkdir(dist, { recursive: true });
  await cp(src, dist, { recursive: true, filter: shipped });
  await cp(platform, dist, { recursive: true, filter: shipped });
  await cp(path.join(root, 'LICENSE'), path.join(dist, 'LICENSE'));
  await writeFile(path.join(dist, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  return dist;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const unknown = args.filter((arg) => !BROWSERS.includes(arg));
  if (unknown.length) {
    console.error(`Unknown browser: ${unknown.join(', ')}. Expected ${BROWSERS.join(', ')}.`);
    process.exit(1);
  }
  for (const browser of args.length ? [...new Set(args)] : BROWSERS) {
    await build(browser);
    console.log(`built dist/${browser}`);
  }
}
