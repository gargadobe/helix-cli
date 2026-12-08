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
// eslint-disable-next-line import/no-unresolved
import { assert } from '@esm-bundle/chai';
import { initSites } from '../src/studio-sites.js';

describe('Studio local sites dashboard', () => {
  let trigger;
  let dashboard;
  let studio;
  let mutations;
  let navigations;
  let state;
  const $ = (selector) => dashboard.querySelector(selector);

  async function waitFor(condition) {
    const deadline = Date.now() + 3000;
    while (!condition()) {
      if (Date.now() > deadline) {
        throw Error('Sites dashboard did not update.');
      }
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => {
        setTimeout(resolve, 5);
      });
    }
  }

  async function open() {
    trigger.click();
    await waitFor(() => $('.site-entry') && dashboard.getAttribute('aria-busy') === 'false');
  }

  beforeEach(() => {
    trigger = document.createElement('button');
    trigger.id = 'workspace-switcher';
    document.body.append(trigger);
    state = {
      registry: '/home/.aem/aem-studio',
      defaultDirectory: '/home/.aem/aem-studio/projects',
      sites: [
        {
          id: 'first', name: 'Current project', directory: '/sites/first', current: true, available: true, running: true,
        },
        {
          id: 'second', name: 'Second <site>', directory: '/sites/second', source: 'https://example.com/', available: true, running: false,
        },
        {
          id: 'missing', name: 'Missing', directory: '/missing', available: false,
        },
      ],
    };
    mutations = [];
    navigations = [];
    studio = {
      route: '/studio',
      async request() { return state; },
      async mutate(...args) {
        mutations.push(args);
        return { url: 'http://127.0.0.1:32100/.aem/cli/studio' };
      },
      async navigate(url) {
        navigations.push(url);
        return false;
      },
    };
    initSites(studio);
    dashboard = document.querySelector('#sites-dashboard');
  });

  afterEach(() => {
    dashboard.close();
    dashboard.remove();
    trigger.remove();
  });

  it('opens from the workspace name, safely renders local sites and filters folders', async () => {
    await open();
    assert.isTrue(dashboard.open);
    assert.isNull($('site'));
    assert.include($('.sites-list').textContent, 'Second <site>');
    assert.isTrue($('[aria-label="Open site Missing"]').disabled);
    const search = $('#sites-search');
    search.value = '/sites/second';
    search.dispatchEvent(new Event('input'));
    assert.equal(dashboard.querySelectorAll('.site-entry').length, 1);
    assert.include($('.sites-list').textContent, 'Second <site>');
    assert.equal(mutations.length, 0);
    $('[aria-label="Close local sites"]').click();
    await waitFor(() => !dashboard.open && document.activeElement === trigger);
    assert.equal(document.activeElement, trigger);
  });

  it('opens a site through the protected API and preserves a cancelled unsaved-draft navigation', async () => {
    await open();
    $('[aria-label="Open site Second <site>"]').click();
    await waitFor(() => navigations.length && dashboard.getAttribute('aria-busy') === 'false');
    assert.deepEqual(mutations, [['/studio/sites/open', 'POST', { id: 'second' }]]);
    assert.isTrue(dashboard.open);
    assert.include($('#sites-status').textContent, 'draft is preserved');
  });

  it('submits create or existing-folder choices and keeps startup failures visible', async () => {
    await open();
    $('#sites-add').click();
    assert.isFalse($('#sites-form').hidden);
    const mode = $('#sites-mode');
    mode.value = 'existing';
    mode.dispatchEvent(new Event('change'));
    assert.equal($('#sites-submit').textContent, 'Open project');
    $('#sites-directory').value = '/sites/existing';
    $('#sites-source').value = 'https://main--demo--org.aem.page/';
    studio.mutate = async (...args) => {
      mutations.push(args);
      throw Error('Folder already exists; choose an existing project.');
    };
    $('#sites-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await waitFor(() => !$('#sites-error').hidden);
    assert.equal(mutations[0][2].mode, 'existing');
    assert.equal(mutations[0][2].source, 'https://main--demo--org.aem.page/');
    assert.equal($('#sites-directory').value, '/sites/existing');
    assert.isFalse($('#sites-submit').disabled);
    assert.equal(navigations.length, 0);
    assert.include($('#sites-error').textContent, 'Folder already exists');
  });

  it('locks duplicate submissions and Escape during startup, then offers the new site without discarding a draft', async () => {
    await open();
    let finish;
    studio.mutate = async (...args) => {
      mutations.push(args);
      return new Promise((resolve) => {
        finish = resolve;
      });
    };
    $('#sites-add').click();
    $('#sites-directory').value = '/sites/new';
    $('#sites-form').dispatchEvent(new Event('submit', { cancelable: true }));
    $('#sites-form').dispatchEvent(new Event('submit', { cancelable: true }));
    assert.equal(mutations.length, 1);
    assert.equal(mutations[0][2].mode, 'create');
    assert.isTrue($('#sites-submit').disabled);
    const cancel = new Event('cancel', { cancelable: true });
    dashboard.dispatchEvent(cancel);
    assert.isTrue(cancel.defaultPrevented);
    finish({ url: 'http://127.0.0.1:32100/.aem/cli/studio' });
    await waitFor(() => navigations.length && dashboard.getAttribute('aria-busy') === 'false');
    assert.include($('#sites-status').textContent, 'current draft is preserved');
  });
});
