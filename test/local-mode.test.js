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
import fs from 'fs';
import path from 'path';
import git from 'isomorphic-git';
import esmock from 'esmock';
import { createTestRoot } from './utils.js';

describe('Local-first development', () => {
  let root;
  let command;
  let LocalUp;

  beforeEach(async () => {
    root = await createTestRoot();
    await git.init({ fs, dir: root, defaultBranch: 'main' });
    await fs.promises.mkdir(path.join(root, 'content'));
    await fs.promises.writeFile(path.join(root, 'content/index.html'), '<body><main><div><h1>Local site</h1><div class="cards"><div><div><p>Card text</p></div></div></div></div></main></body>');
    await fs.promises.writeFile(path.join(root, 'head.html'), '<script type="module" src="/scripts.js"></script>');
    await fs.promises.writeFile(path.join(root, 'scripts.js'), 'document.body.dataset.local = "true";');
    LocalUp = await esmock('../src/up.cmd.js', {
      '../src/update-check.js': { checkForUpdates: async () => {} },
    });
    command = new LocalUp().withDirectory(root).withHttpPort(0).withLiveReload(false)
      .withOpen(false);
  });

  afterEach(async () => {
    await command.stop();
    await fs.promises.rm(root, { recursive: true, force: true });
  });

  it('renders local pages, plain fragments and code with no remote or published origin', async () => {
    await command.withLocal(true).withStudio(true).run();
    const base = `http://127.0.0.1:${command.project.server.port}`;
    const response = await fetch(`${base}/`);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /<h1[^>]*>Local site<\/h1>/);
    assert.match(html, /class="cards"/);
    assert.match(html, /src="\/scripts.js"/);
    assert.doesNotMatch(html, /hlx:proxyUrl/);
    assert.match(await (await fetch(`${base}/index.plain.html`)).text(), /Card text/);
    assert.equal((await fetch(`${base}/scripts.js`)).status, 200);
    assert.equal((await fetch(`${base}/missing`)).status, 404);
    assert.match(await (await fetch(`${base}/.aem/cli/studio`)).text(), /AEM Content Studio/);
    assert.equal(command.project.proxyUrl, null);
  });

  it('rejects contradictory local and remote options', async () => {
    await assert.rejects(command.withLocal(true).withUrl('https://example.com').init(), /cannot be used together/);
  });

  it('still requires an origin for normal proxy mode', async () => {
    await assert.rejects(command.init(), /No git remote found|Could not find refs/);
  });
});
