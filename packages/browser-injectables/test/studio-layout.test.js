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
/* global KeyboardEvent */
// eslint-disable-next-line import/no-unresolved
import { assert } from '@esm-bundle/chai';
import { initLayout } from '../src/studio-layout.js';

describe('Studio resizable workspace', () => {
  let workspace;
  let dispose;
  let matchMedia;
  let previous;
  const key = 'aem-studio-layout';

  beforeEach(() => {
    previous = window.localStorage.getItem(key);
    window.localStorage.removeItem(key);
    matchMedia = window.matchMedia;
    window.matchMedia = () => ({ matches: true });
    workspace = document.createElement('div');
    workspace.style.width = '1252px';
    workspace.innerHTML = `<div class="rail" style="width:52px"></div>
      <div data-resize="sidebar"></div><div data-resize="editor"></div>`;
    document.body.append(workspace);
    dispose = initLayout(workspace);
  });

  afterEach(() => {
    dispose();
    workspace.remove();
    window.matchMedia = matchMedia;
    if (previous === null) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, previous);
    }
  });

  const press = (handle, keyName, shiftKey = false) => handle.dispatchEvent(new KeyboardEvent('keydown', {
    key: keyName, shiftKey, cancelable: true,
  }));

  it('resizes either divider by keyboard and preserves readable minimum widths', () => {
    const side = workspace.querySelector('[data-resize="sidebar"]');
    const editor = workspace.querySelector('[data-resize="editor"]');
    press(side, 'ArrowRight');
    assert.equal(side.getAttribute('aria-valuenow'), '316');
    press(side, 'Home');
    assert.equal(side.getAttribute('aria-valuenow'), '200');
    press(side, 'End');
    assert.equal(side.getAttribute('aria-valuenow'), '760');
    press(editor, 'Home');
    assert.equal(editor.getAttribute('aria-valuenow'), '220');
    press(side, 'Home');
    press(editor, 'End');
    assert.equal(editor.getAttribute('aria-valuenow'), '780');
    press(editor, 'ArrowLeft', true);
    assert.equal(editor.getAttribute('aria-valuenow'), '716');
  });

  it('restores persisted desktop proportions and resets both dividers on double-click', () => {
    const side = workspace.querySelector('[data-resize="sidebar"]');
    press(side, 'ArrowRight');
    dispose();
    dispose = initLayout(workspace);
    assert.equal(side.getAttribute('aria-valuenow'), '316');
    side.dispatchEvent(new Event('dblclick'));
    assert.equal(side.getAttribute('aria-valuenow'), '300');
    assert.equal(workspace.querySelector('[data-resize="editor"]').getAttribute('aria-valuenow'), '450');
  });

  it('ignores malformed stored layout values', () => {
    dispose();
    window.localStorage.setItem(key, '{"sidebar":"wide","ratio":null}');
    dispose = initLayout(workspace);
    assert.equal(workspace.querySelector('[data-resize="sidebar"]').getAttribute('aria-valuenow'), '300');
  });
});
