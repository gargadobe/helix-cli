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
import { initChanges } from '../src/studio-changes.js';

describe('Studio Changes panel', () => {
  let panel;
  let studio;
  let events;
  let requests;
  let mutations;
  let messages;
  let accepted;
  let state;

  async function waitFor(condition) {
    const end = Date.now() + 3000;
    while (!condition()) {
      if (Date.now() > end) {
        throw new Error('Changes panel did not update.');
      }
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => {
        setTimeout(resolve, 10);
      });
    }
  }

  async function open() {
    events.get('tab')('changes');
    await waitFor(() => panel.querySelector('[data-publish="content"]'));
  }

  beforeEach(() => {
    panel = document.createElement('section');
    panel.id = 'panel-changes';
    panel.innerHTML = `<button id="changes-refresh">Refresh</button>
      <p id="changes-draft" hidden>Save your draft</p>
      <textarea id="changes-message" required>Update code</textarea>
      <div id="changes-list"></div>
      <dialog id="changes-diff" aria-label="Saved file comparison" hidden></dialog>`;
    document.body.append(panel);
    state = {
      code: {
        files: [{ path: 'scripts/app.js', status: 'modified' }],
        destination: 'org/site',
        branch: 'main',
        revision: 'code-review',
        canPublish: true,
      },
      content: {
        files: [{ path: 'index.html', status: 'modified' }],
        destination: 'org/site',
        revision: 'content-review',
        canPublish: true,
      },
    };
    events = new Map();
    requests = [];
    mutations = [];
    messages = [];
    accepted = false;
    studio = {
      route: '/studio',
      dirty: false,
      on(name, callback) { events.set(name, callback); },
      async request(url) {
        requests.push(url);
        if (url.endsWith('/content/auth')) {
          return state.authentication;
        }
        if (url.includes('/diff?')) {
          return {
            path: 'index.html',
            baseline: 'Last DA sync',
            before: 'Before',
            after: '<script>Never execute</script>',
          };
        }
        return state;
      },
      async mutate(...args) {
        mutations.push(args);
        return { message: 'Published' };
      },
      async confirm() { return accepted; },
      message(...args) { messages.push(args); },
    };
    initChanges(studio);
  });

  afterEach(() => panel.remove());

  it('loads lazily and keeps code and content destinations separate', async () => {
    assert.equal(requests.length, 0);
    assert.isNull(panel.querySelector('#changes-message'));
    await open();
    assert.deepEqual([...panel.querySelectorAll('h3')].map((heading) => heading.textContent), [
      'Content → DA', 'Code → Git',
    ]);
    assert.isNotNull(panel.querySelector('button[title="scripts/app.js"]'));
    assert.include(panel.textContent, 'index.html');
    assert.equal(mutations.length, 0);
  });

  it('switches independent tabs with the keyboard and keeps the commit message in Code', async () => {
    await open();
    const content = panel.querySelector('#changes-tab-content');
    const code = panel.querySelector('#changes-tab-code');
    assert.equal(content.getAttribute('aria-selected'), 'true');
    assert.isFalse(panel.querySelector('#changes-content').hidden);
    assert.isTrue(panel.querySelector('#changes-code').hidden);
    assert.isNotNull(panel.querySelector('#changes-code #changes-message'));
    content.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    assert.equal(document.activeElement, code);
    assert.equal(code.getAttribute('aria-selected'), 'true');
    assert.equal(content.tabIndex, -1);
    assert.isTrue(panel.querySelector('#changes-content').hidden);
    assert.isFalse(panel.querySelector('#changes-code').hidden);
    code.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    assert.equal(document.activeElement, content);
    assert.equal(mutations.length, 0);
  });

  it('groups files into nested folders and preserves collapsed state, tab and commit draft', async () => {
    state.code.files.push(
      { path: 'blocks/cards/cards.js', status: 'added' },
      { path: 'blocks/cards/cards.css', status: 'modified' },
      { path: 'blocks/hero/hero.js', status: 'deleted' },
    );
    await open();
    panel.querySelector('#changes-tab-code').click();
    const folder = panel.querySelector('[data-change-folder="code:blocks/cards/"]');
    assert.equal(folder.querySelector('summary > span').textContent, 'cards');
    assert.equal(folder.querySelector('summary .badge').textContent, '2');
    assert.deepEqual([...folder.querySelectorAll('button > span:last-child')].map((name) => name.textContent), [
      'cards.css', 'cards.js',
    ]);
    assert.equal(panel.querySelector('#changes-tab-code .badge').textContent, '4');
    panel.querySelector('button[title="blocks/cards/cards.js"]').click();
    await waitFor(() => requests.some((url) => url.endsWith('target=code&path=blocks%2Fcards%2Fcards.js')));
    panel.querySelector('dialog').close();
    folder.open = false;
    panel.querySelector('#changes-message').value = 'Keep this commit draft';
    panel.querySelector('#changes-refresh').click();
    await waitFor(() => panel.querySelector('[data-change-folder="code:blocks/cards/"]') !== folder);
    assert.isFalse(panel.querySelector('[data-change-folder="code:blocks/cards/"]').open);
    assert.isFalse(panel.querySelector('#changes-code').hidden);
    assert.equal(panel.querySelector('#changes-message').value, 'Keep this commit draft');
  });

  it('starts and cancels Adobe sign-in without connecting or uploading content', async () => {
    state.authentication = { state: 'idle', authenticated: false };
    studio.mutate = async (...args) => {
      mutations.push(args);
      state.authentication = {
        state: args[0].endsWith('/cancel') ? 'idle' : 'waiting',
        authenticated: false,
        message: 'No content uploaded.',
      };
      return state.authentication;
    };
    await open();
    assert.equal(mutations.length, 0);
    panel.querySelector('[data-da-auth="signin"]').click();
    await waitFor(() => panel.querySelector('[data-da-auth="cancel"]'));
    assert.isTrue(panel.querySelector('[data-publish="content"]').disabled);
    panel.querySelector('[data-da-auth="cancel"]').click();
    await waitFor(() => panel.querySelector('[data-da-auth="signin"]'));
    assert.deepEqual(mutations.map(([url]) => url), [
      '/studio/changes/content/auth', '/studio/changes/content/auth/cancel',
    ]);
  });

  it('keeps API-token authentication noninteractive and available without browser sign-in', async () => {
    state.authentication = { state: 'idle', authenticated: true, method: 'api-token' };
    await open();
    assert.isTrue(panel.querySelector('[data-da-auth="signin"]').disabled);
    assert.include(panel.textContent, 'AEM_DA_TOKEN');
    assert.isFalse(panel.querySelector('[data-publish="content"]').disabled);
    assert.equal(mutations.length, 0);
  });

  it('updates completed browser sign-in without automatically uploading or connecting', async () => {
    state.authentication = { state: 'waiting', authenticated: false };
    await open();
    assert.isTrue(panel.querySelector('[data-publish="content"]').disabled);
    state.authentication = { state: 'signed-in', authenticated: true, message: 'Signed in with Adobe.' };
    await waitFor(() => panel.querySelector('.changes-auth').textContent.includes('Signed in with Adobe.'));
    assert.isNotNull(panel.querySelector('[data-da-auth="signin"]'));
    assert.equal(mutations.length, 0);
    assert.isFalse(panel.querySelector('[data-publish="content"]').disabled);
  });

  it('keeps failed sign-in recoverable without changing content or the selected tab', async () => {
    studio.mutate = async () => {
      throw Error('Callback port 9898 is unavailable');
    };
    await open();
    panel.querySelector('[data-da-auth="signin"]').click();
    await waitFor(() => messages.length > 0 && !panel.querySelector('[data-da-auth="signin"]').disabled);
    assert.deepEqual(messages[0], ['Callback port 9898 is unavailable', true]);
    assert.equal(panel.querySelector('#changes-tab-content').getAttribute('aria-selected'), 'true');
    assert.equal(mutations.length, 0);
  });

  it('compares saved files as inert text and allows closing failed comparisons', async () => {
    await open();
    panel.querySelectorAll('.change-files button')[1].click();
    const dialog = panel.querySelector('dialog');
    await waitFor(() => dialog.querySelectorAll('pre').length === 2);
    assert.isTrue(dialog.open);
    assert.include(dialog.textContent, '<script>Never execute</script>');
    assert.isNull(dialog.querySelector('script'));
    dialog.querySelector('button').click();
    await waitFor(() => dialog.hidden);
    studio.request = async () => {
      throw Error('Comparison unavailable');
    };
    panel.querySelector('.change-files button').click();
    await waitFor(() => dialog.textContent.includes('Comparison unavailable'));
    dialog.querySelector('button').click();
    await waitFor(() => dialog.hidden);
  });

  it('never sends a mutation when publishing is cancelled', async () => {
    await open();
    panel.querySelector('[data-publish="code"]').click();
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
    assert.equal(mutations.length, 0);
  });

  it('requires a message and sends only the reviewed revision to the explicit code endpoint', async () => {
    await open();
    accepted = true;
    const input = panel.querySelector('#changes-message');
    input.value = '';
    panel.querySelector('[data-publish="code"]').click();
    assert.equal(mutations.length, 0);
    input.value = 'Update styles';
    panel.querySelector('[data-publish="code"]').click();
    await waitFor(() => mutations.length === 1);
    assert.deepEqual(mutations[0], [
      '/studio/changes/publish/code', 'POST',
      { revision: 'code-review', message: 'Update styles' },
    ]);
  });

  it('blocks content upload while dirty, including edits made during confirmation', async () => {
    await open();
    accepted = true;
    studio.dirty = true;
    events.get('change')();
    assert.isTrue(panel.querySelector('[data-publish="content"]').disabled);
    assert.isFalse(panel.querySelector('[data-publish="code"]').disabled);
    assert.isFalse(panel.querySelector('#changes-draft').hidden);
    studio.dirty = false;
    events.get('change')();
    studio.confirm = async () => {
      studio.dirty = true;
      return true;
    };
    panel.querySelector('[data-publish="content"]').click();
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
    assert.equal(mutations.length, 0);
  });

  it('keeps plain HTTP imports local without suggesting a DA clone', async () => {
    state.content = {
      files: [{ path: 'index.html', status: 'local' }],
      canPublish: false,
      reason: 'Local HTML documents. DA publishing is not connected.',
    };
    await open();
    assert.isTrue(panel.querySelector('[data-publish="content"]').disabled);
    assert.include(panel.textContent, 'Local');
    assert.notInclude(panel.textContent, 'content clone');
  });

  it('reports upload failures and refreshes without retrying a remote write', async () => {
    await open();
    accepted = true;
    studio.mutate = async (...args) => {
      mutations.push(args);
      throw Error('Files changed; review again');
    };
    panel.querySelector('[data-publish="content"]').click();
    await waitFor(() => messages.length > 0 && requests.length === 2);
    assert.deepEqual(messages[0], ['Files changed; review again', true]);
    assert.equal(mutations.length, 1);
    assert.isFalse(panel.querySelector('#changes-refresh').disabled);
  });

  it('connects DA separately and publishes only the selected remote-reviewed files', async () => {
    Object.assign(state.content, {
      mode: 'http', canConnect: true, canPublish: false, reviewed: [],
    });
    const { mutate } = studio;
    studio.mutate = async (...args) => {
      const result = await mutate(...args);
      if (args[0].endsWith('/connect')) {
        Object.assign(state.content, { canConnect: false, canReview: true });
      } else if (args[0].endsWith('/review')) {
        Object.assign(state.content, { canPublish: true, reviewed: args[2].paths });
      }
      return result;
    };
    await open();
    accepted = true;
    panel.querySelector('[aria-label="DA organization/site"]').value = 'org/site';
    panel.querySelector('[data-da-action="connect"]').click();
    await waitFor(() => panel.querySelector('[data-da-file]'));
    assert.deepEqual(mutations[0], [
      '/studio/changes/content/connect', 'POST', { org: 'org', site: 'site' },
    ]);
    assert.isTrue(panel.querySelector('[data-publish="content"]').disabled);
    panel.querySelector('[data-da-file]').click();
    panel.querySelector('[data-da-action="review"]').click();
    await waitFor(() => !panel.querySelector('[data-publish="content"]').disabled);
    assert.deepEqual(mutations[1], [
      '/studio/changes/content/review', 'POST',
      { paths: ['index.html'], revision: 'content-review' },
    ]);
    panel.querySelector('[data-da-file]').click();
    assert.isTrue(panel.querySelector('[data-publish="content"]').disabled);
    panel.querySelector('[data-da-file]').click();
    panel.querySelector('[data-publish="content"]').click();
    await waitFor(() => mutations.length === 3);
    assert.deepEqual(mutations[2], [
      '/studio/changes/publish/content', 'POST',
      { revision: 'content-review', message: 'Update code', paths: ['index.html'] },
    ]);
  });
});
