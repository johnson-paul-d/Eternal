// The pages list every code file they need up front, so the browser fetches them together. Found one after
// another, each round would cost another trip to the server.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(`../public${path}`, import.meta.url), 'utf8');

/** Every file that `start` imports, directly or through other files. */
function needs(start, found = new Set()) {
  for (const [, file] of read(start).matchAll(/^(?:import|export)[^'"]*from '(\.[^']+)'|^import '(\.[^']+)'/gm)) {
    const path = posix.join(posix.dirname(start), file);
    if (!found.has(path)) { found.add(path); needs(path, found); }
  }
  return found;
}

for (const [page, start] of [['/index.html', '/js/player.js'], ['/host.html', '/js/host.js']]) {
  test(`${page} names every code file that ${start} needs, and no others`, () => {
    const listed = [...read(page).matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map(([, href]) => href);
    assert.deepEqual(listed.sort(), [...needs(start)].sort());
  });
}
