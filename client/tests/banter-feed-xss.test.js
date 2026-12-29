import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const clientRoot = fileURLToPath(new URL('..', import.meta.url));
let vite;
let BanterFeed;

before(async () => {
  vite = await createServer({
    configFile: false,
    root: clientRoot,
    server: { middlewareMode: true },
    appType: 'custom',
  });
  ({ default: BanterFeed } = await vite.ssrLoadModule('/src/components/BanterFeed.jsx'));
});

after(async () => {
  if (vite) {
    await vite.close();
  }
});

test('renders stored chat markup as escaped text, never executable HTML', () => {
  const attack = '<script>alert("stored-xss")</script>';
  const markup = renderToStaticMarkup(React.createElement(BanterFeed, {
    announcement: '',
    messages: [{ sender: { displayName: attack }, message: attack }],
    sourceEvents: [],
  }));

  assert.ok(markup.includes('&lt;script&gt;alert(&quot;stored-xss&quot;)&lt;/script&gt;'));
  assert.equal(markup.includes('<script>'), false);
});
