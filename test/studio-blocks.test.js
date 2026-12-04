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
import path from 'path';
import fs from 'fs/promises';
import StudioBlocks, { COLLECTION_REF } from '../src/server/StudioBlocks.js';
import { Nock, createTestRoot } from './utils.js';

const RAW = `/adobe/aem-block-collection/${COLLECTION_REF}`;
const TREE = `/repos/adobe/aem-block-collection/git/trees/${COLLECTION_REF}?recursive=1`;
const files = [
  'blocks/accordion/accordion.js', 'blocks/accordion/accordion.css',
  'blocks/carousel/carousel.js', 'blocks/carousel/carousel.css', 'scripts/placeholders.js',
];

describe('Studio block catalog', () => {
  let root;
  let blocks;
  let nock;

  function catalog() {
    nock('https://api.github.com').get(TREE).reply(200, {
      tree: files.map((file) => ({ path: file, type: 'blob', mode: '100644' })),
    });
  }

  beforeEach(async () => {
    nock = new Nock();
    root = await createTestRoot();
    await fs.mkdir(path.join(root, 'blocks/custom'), { recursive: true });
    await fs.mkdir(path.join(root, 'scripts'));
    await fs.writeFile(path.join(root, 'blocks/custom/custom.js'), 'Project code');
    await fs.writeFile(path.join(root, 'scripts/aem.js'), 'Project runtime');
    blocks = new StudioBlocks({ directory: root });
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
    nock.done();
  });

  it('discovers project blocks without network access and ignores symbolic links', async () => {
    await fs.symlink(path.join(root, 'blocks/custom'), path.join(root, 'blocks/linked'));
    assert.deepEqual((await blocks.list('project')).map((block) => block.name), ['custom']);
    const sample = await blocks.sample('custom', 'project');
    assert.equal(sample.starter, true);
    assert.match(sample.html, /class="custom"/);
  });

  it('lists the collection alongside installation status and caches the pinned catalog', async () => {
    catalog();
    await fs.mkdir(path.join(root, 'blocks/accordion'));
    await fs.writeFile(path.join(root, 'blocks/accordion/accordion.js'), 'Local accordion');
    const entries = await blocks.list('collection');
    assert.deepEqual(entries.map((block) => [block.name, block.installed]), [['accordion', true], ['carousel', false]]);
    await blocks.list('collection');
  });

  it('installs shared helpers privately without overwriting the project runtime', async () => {
    catalog();
    nock('https://raw.githubusercontent.com').get(`${RAW}/blocks/carousel/carousel.js`)
      .reply(200, "import { fetchPlaceholders } from '../../scripts/placeholders.js';\nexport default function decorate() {}");
    nock('https://raw.githubusercontent.com').get(`${RAW}/scripts/placeholders.js`)
      .reply(200, "import { toCamelCase } from './aem.js';\nexport function fetchPlaceholders() {}");
    nock('https://raw.githubusercontent.com').get(`${RAW}/blocks/carousel/carousel.css`).reply(200, '.carousel { color: red; }');
    nock('https://raw.githubusercontent.com').get(`${RAW}/LICENSE`).reply(200, 'Apache License');
    await blocks.install('carousel');
    assert.match(await fs.readFile(path.join(root, 'blocks/carousel/carousel.js'), 'utf8'), /\.\/_collection\/scripts\/placeholders.js/);
    assert.match(await fs.readFile(path.join(root, 'blocks/carousel/_collection/scripts/placeholders.js'), 'utf8'), /\.\.\/\.\.\/\.\.\/\.\.\/scripts\/aem.js/);
    assert.equal(await fs.readFile(path.join(root, 'scripts/aem.js'), 'utf8'), 'Project runtime');
    assert.equal(await fs.readFile(path.join(root, 'blocks/carousel/LICENSE'), 'utf8'), 'Apache License');
    assert.equal((await blocks.list('project')).some((block) => block.name === 'carousel'), true);
    assert.equal((await fs.readdir(path.join(root, 'blocks'))).some((name) => name.startsWith('.aem-install')), false);
  });

  it('refuses replacing existing blocks and unsafe paths', async () => {
    catalog();
    await fs.mkdir(path.join(root, 'blocks/accordion'));
    await fs.writeFile(path.join(root, 'blocks/accordion/keep.txt'), 'Keep me');
    await assert.rejects(blocks.install('accordion'), { status: 409 });
    assert.equal(await fs.readFile(path.join(root, 'blocks/accordion/keep.txt'), 'utf8'), 'Keep me');
    await assert.rejects(blocks.install('../escape'), { status: 400 });
    await assert.rejects(blocks.list('other'), { status: 400 });
  });

  it('leaves no installed block after a dependency download fails', async () => {
    catalog();
    nock('https://raw.githubusercontent.com').get(`${RAW}/blocks/carousel/carousel.js`)
      .reply(200, "import '../../scripts/placeholders.js';");
    nock('https://raw.githubusercontent.com').get(`${RAW}/scripts/placeholders.js`).reply(503);
    await assert.rejects(blocks.install('carousel'), { status: 502 });
    await assert.rejects(fs.stat(path.join(root, 'blocks/carousel')), { code: 'ENOENT' });
  });

  it('uses official samples without active markup and resolves media against their origin', async () => {
    nock('https://main--aem-block-collection--adobe.aem.page')
      .get('/block-collection/accordion.plain.html')
      .reply(200, '<div><div class="accordion"><div><div><p id="example" onclick="bad()">Title</p></div><div><img src="/media.png"><script>bad()</script></div></div></div></div>');
    const sample = await blocks.sample('accordion', 'collection');
    assert.equal(sample.starter, false);
    assert.match(sample.html, /https:\/\/main--aem-block-collection--adobe.aem.page\/media.png/);
    assert.doesNotMatch(sample.html, /onclick|<script|id="example"/);
  });
});
