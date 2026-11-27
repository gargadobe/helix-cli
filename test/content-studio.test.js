/*
 * Copyright 2026 Adobe. All rights reserved.
 * This file is licensed to you under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License. You may obtain a copy
 * of the License at http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software distributed under
 * the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR REPRESENTATIONS
 * OF ANY KIND, either express or implied. See the License for the specific language
 * governing permissions and limitations under the License.
 */
import assert from 'assert';
import http from 'http';
import path from 'path';
import fs from 'fs/promises';
import sinon from 'sinon';
import { HelixServer } from '../src/server/HelixServer.js';
import ContentStudio from '../src/server/ContentStudio.js';
import { createTestRoot } from './utils.js';

describe('Local content Studio', () => {
  let root;
  let server;
  let listener;
  let base;
  let token;
  const original = '<main><div><h1>Hello</h1><table><tr><th>Hero</th></tr><tr><td>Welcome</td></tr></table></div></main>';

  async function start(enabled = true) {
    server = new HelixServer({
      directory: root,
      log: { info() {}, debug() {} },
    }).withStudio(enabled);
    sinon.stub(server, 'handleProxyModeRequest').callsFake((req, res) => res.send('normal proxy'));
    await server.setupApp();
    listener = http.createServer(server.app);
    await new Promise((resolve) => {
      listener.listen(0, '127.0.0.1', resolve);
    });
    server.withPort(listener.address().port);
    base = `http://127.0.0.1:${server.port}/.aem/cli/studio`;
  }

  async function session() {
    const response = await fetch(`${base}/session`);
    ({ token } = await response.json());
  }

  async function read(pagePath = '/') {
    const response = await fetch(`${base}/page?path=${encodeURIComponent(pagePath)}`);
    return { response, body: await response.json() };
  }

  function save(html, revision, headers = {}) {
    return fetch(`${base}/page?path=/`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-aem-studio-token': token, ...headers },
      body: JSON.stringify({ html, revision }),
    });
  }

  beforeEach(async () => {
    root = await createTestRoot();
    await fs.mkdir(path.join(root, 'content'));
    await fs.writeFile(path.join(root, 'content/index.html'), original);
  });

  afterEach(async () => {
    if (listener) {
      await new Promise((resolve) => {
        listener.close(resolve);
      });
      listener = null;
    }
    sinon.restore();
    await fs.rm(root, { recursive: true, force: true });
  });

  it('leaves existing routes untouched when disabled', async () => {
    await start(false);
    assert.equal(await (await fetch(base)).text(), 'normal proxy');
    assert.equal(await (await fetch(`${base}/session`)).text(), 'normal proxy');
  });

  it('serves the opt-in shell and packaged assets, with a sandboxed authoring frame', async () => {
    await start();
    const response = await fetch(base);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'self'/);
    const html = await response.text();
    assert.match(html, /id="document"[^>]*sandbox="allow-same-origin allow-scripts"/);
    for (const asset of ['studio.js', 'studio.css']) {
      // eslint-disable-next-line no-await-in-loop
      const assetResponse = await fetch(`${base}/${asset}`);
      assert.equal(assetResponse.status, 200);
    }
    assert.equal(await (await fetch(base.replace('/.aem/cli/studio', '/about'))).text(), 'normal proxy');
  });

  it('reads and saves only local authored content, preserving a real revision', async () => {
    await start();
    await session();
    const { body } = await read();
    assert.equal(body.html, original);
    const updated = original.replace('Welcome', 'Updated');
    const response = await save(updated, body.revision);
    assert.equal(response.status, 200);
    assert.equal(await fs.readFile(path.join(root, 'content/index.html'), 'utf8'), updated);
    assert.notEqual((await response.json()).revision, body.revision);
    assert.deepEqual(await fs.readdir(path.join(root, 'content')), ['index.html']);
  });

  it('rejects missing tokens, cross-origin callers and rebinding Host headers', async () => {
    await start();
    await session();
    const { body } = await read();
    assert.equal((await save(original, body.revision, { 'x-aem-studio-token': '' })).status, 401);
    assert.equal((await save(original, body.revision, { Origin: 'https://example.com' })).status, 403);
    const rebindingStatus = await new Promise((resolve, reject) => {
      http.get(`${base}/session`, { headers: { Host: `evil.example:${server.port}` } }, (response) => {
        response.resume();
        resolve(response.statusCode);
      }).on('error', reject);
    });
    assert.equal(rebindingStatus, 403);
    assert.equal((await fetch(`${base}/session`, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
    assert.equal(await fs.readFile(path.join(root, 'content/index.html'), 'utf8'), original);
  });

  it('refuses stale and concurrent saves instead of overwriting newer edits', async () => {
    await start();
    await session();
    const { body } = await read();
    await fs.writeFile(path.join(root, 'content/index.html'), 'IDE edit');
    assert.equal((await save(original, body.revision)).status, 409);
    assert.equal(await fs.readFile(path.join(root, 'content/index.html'), 'utf8'), 'IDE edit');
    const latest = await read();
    const responses = await Promise.all([
      save('First edit', latest.body.revision),
      save('Second edit', latest.body.revision),
    ]);
    assert.deepEqual(responses.map((response) => response.status).sort(), [200, 409]);
  });

  it('rejects invalid paths, missing pages and symlinks without creating files', async () => {
    await start();
    for (const pagePath of ['/../head', '/.git/config', '/%2e%2e/head', '/a\\b', '//example.com', '/index.html']) {
      // eslint-disable-next-line no-await-in-loop
      assert.equal((await read(pagePath)).response.status, 400);
    }
    assert.equal((await read('/missing')).response.status, 404);
    await fs.writeFile(path.join(root, 'secret.html'), 'outside content');
    await fs.symlink(path.join(root, 'secret.html'), path.join(root, 'content/link.html'));
    assert.equal((await read('/link')).response.status, 403);
    await fs.symlink(root, path.join(root, 'content/outside'));
    assert.equal((await read('/outside/secret')).response.status, 403);
    await fs.rename(path.join(root, 'content'), path.join(root, 'authored'));
    await fs.symlink(path.join(root, 'authored'), path.join(root, 'content'));
    assert.equal((await read('/')).response.status, 403);
  });

  it('validates save bodies and limits their size', async () => {
    await start();
    await session();
    const { body } = await read();
    assert.equal((await save('', body.revision)).status, 400);
    assert.equal((await save(original, null)).status, 400);
    assert.equal((await save(original, body.revision, { 'Content-Type': 'text/plain' })).status, 415);
    assert.equal((await save('x'.repeat(2 * 1024 * 1024), body.revision)).status, 413);
  });

  it('maps directory pages and nested paths to the same content lookup as the server', async () => {
    await start();
    await fs.mkdir(path.join(root, 'content/products'));
    await fs.writeFile(path.join(root, 'content/products/index.html'), 'Directory page');
    assert.equal((await read('/products/')).body.html, 'Directory page');
    assert.equal((await read('/products/index')).body.html, 'Directory page');
  });

  it('refuses enabling Studio on a non-loopback listener', async () => {
    const project = { directory: root };
    await assert.rejects(new HelixServer(project).withAddr('*').withStudio(true).setupApp(), /loopback/);
    const studio = new ContentStudio(project, { port: 3000, scheme: 'http' });
    assert.throws(() => studio.authorize({
      protocol: 'http', headers: {}, get: () => 'example.com:3000',
    }), /local requests/);
  });

  it('accepts loopback hosts when the browser omits the default HTTP port', () => {
    const studio = new ContentStudio({ directory: root }, { port: 80, scheme: 'http' });
    assert.doesNotThrow(() => studio.authorize({
      protocol: 'http', headers: { origin: 'http://localhost' }, get: () => 'localhost',
    }));
    assert.throws(() => studio.authorize({
      protocol: 'http', headers: {}, get: () => '[',
    }), /local requests/);
  });
});
