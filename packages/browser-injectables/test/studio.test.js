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

describe('Local content Studio browser', () => {
  let frame;
  let doc;
  let editor;

  async function waitFor(condition) {
    const deadline = Date.now() + 5000;
    while (!condition()) {
      if (Date.now() > deadline) {
        throw new Error('Studio did not reach the expected state.');
      }
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => {
        setTimeout(resolve, 10);
      });
    }
  }

  function edit(text) {
    editor.querySelector('p').textContent = text;
    editor.dispatchEvent(new Event('input'));
  }

  beforeEach(async () => {
    frame = document.createElement('iframe');
    document.body.append(frame);
    const previewUrl = new URL('./studio-preview.html', import.meta.url).pathname;
    frame.src = `${new URL('./studio-fixture.html', import.meta.url).href}?path=${encodeURIComponent(previewUrl)}`;
    await waitFor(() => frame.contentWindow.ready
      && frame.contentDocument.querySelector('#document').contentDocument?.body?.isContentEditable);
    doc = frame.contentDocument;
    editor = doc.querySelector('#document').contentDocument.body;
  });

  afterEach(() => {
    frame.remove();
  });

  it('saves table text without editor attributes or losing document metadata', async () => {
    edit('Updated text');
    assert.isFalse(doc.querySelector('#save').disabled);
    doc.querySelector('#save').click();
    await waitFor(() => doc.querySelector('#status').textContent.startsWith('Saved locally'));
    assert.include(frame.contentWindow.model.html, '<p>Updated text</p>');
    assert.include(frame.contentWindow.model.html, '<title>Keep title</title>');
    assert.include(frame.contentWindow.model.html, 'content="Keep metadata"');
    assert.include(frame.contentWindow.model.html, '<th>Hero</th>');
    assert.notInclude(frame.contentWindow.model.html, 'contenteditable');
    assert.equal(frame.contentWindow.savedToken, 'session-token');
    assert.isTrue(doc.querySelector('#save').disabled);
  });

  it('keeps unsaved text on a conflict and reloads only after confirmation', async () => {
    edit('Unsaved edit');
    frame.contentWindow.model = {
      html: '<main><p>IDE edit</p></main>', revision: 'external',
    };
    doc.querySelector('#save').click();
    await waitFor(() => doc.querySelector('#status').textContent.includes('file changed'));
    assert.equal(editor.querySelector('p').textContent, 'Unsaved edit');
    assert.isFalse(doc.querySelector('#save').disabled);
    doc.querySelector('#reload').click();
    assert.equal(editor.querySelector('p').textContent, 'Unsaved edit');
    frame.contentWindow.discard = true;
    doc.querySelector('#reload').click();
    await waitFor(() => doc.querySelector('#document').contentDocument.body.textContent === 'IDE edit');
    assert.isTrue(doc.querySelector('#save').disabled);
  });

  it('pastes plain text rather than executable markup', async () => {
    const editorDoc = editor.ownerDocument;
    const range = editorDoc.createRange();
    range.selectNodeContents(editor.querySelector('p'));
    const selection = editorDoc.defaultView.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    const paste = new Event('paste', { cancelable: true });
    Object.defineProperty(paste, 'clipboardData', {
      value: { getData: () => '<img src=x onerror=alert(1)>' },
    });
    editor.dispatchEvent(paste);
    assert.isNull(editor.querySelector('img'));
    assert.include(editor.textContent, '<img src=x onerror=alert(1)>');
    doc.querySelector('#save').click();
    await waitFor(() => doc.querySelector('#status').textContent.startsWith('Saved locally'));
    assert.include(frame.contentWindow.model.html, '&lt;img');
  });

  it('blocks authored scripts while keeping text editing functional', async () => {
    frame.contentWindow.model = {
      html: '<main><p>Safe text</p><script>parent.authoredScriptRan = true;</script><img src="/missing" onerror="parent.authoredScriptRan = true"></main>',
      revision: 'unsafe-source',
    };
    doc.querySelector('#reload').click();
    await waitFor(() => doc.querySelector('#document').contentDocument.body.textContent.includes('Safe text')
      && !doc.querySelector('#reload').disabled);
    const current = doc.querySelector('#document').contentDocument;
    assert.include(current.querySelector('meta[http-equiv]').content, "script-src 'none'");
    assert.isUndefined(frame.contentWindow.authoredScriptRan);
    current.querySelector('img').dispatchEvent(new Event('error'));
    assert.isUndefined(frame.contentWindow.authoredScriptRan);
    editor = current.body;
    edit('Still editable');
    assert.isFalse(doc.querySelector('#save').disabled);
  });

  it('keeps the page selector aligned with the document after a failed navigation', async () => {
    const input = doc.querySelector('#page-path');
    const originalPath = input.value;
    input.value = '/missing';
    doc.querySelector('#page-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await waitFor(() => doc.querySelector('#status').textContent.includes('not found'));
    assert.equal(input.value, originalPath);
    assert.equal(editor.querySelector('p').textContent, 'Original');
    assert.isTrue(doc.querySelector('#save').disabled);
  });
});
