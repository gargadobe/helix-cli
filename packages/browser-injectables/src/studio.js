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
/* global DOMParser */
const route = '/.aem/cli/studio';
const pageInput = document.querySelector('#page-path');
const saveButton = document.querySelector('#save');
const reloadButton = document.querySelector('#reload');
const documentFrame = document.querySelector('#document');
const previewFrame = document.querySelector('#preview');
const status = document.querySelector('#status');
let pagePath;
let revision;
let token;
let source;
let dirty = false;
let busy = false;
let fullDocument;
let editable;

function message(text, error = false) {
  status.textContent = text;
  status.classList.toggle('error', error);
}

function setBusy(value) {
  busy = value;
  saveButton.disabled = value || !dirty;
  reloadButton.disabled = value;
  document.querySelector('#page-form button').disabled = value;
  if (editable) {
    editable.contentEditable = String(!value);
  }
}

async function request(url, options) {
  const response = await fetch(url, options);
  const body = await response.json();
  if (!response.ok) {
    throw new Error(body.message);
  }
  return body;
}

function confirmDiscard() {
  // eslint-disable-next-line no-alert
  return !dirty || window.confirm('Discard unsaved local edits?');
}

function refreshPreview() {
  previewFrame.src = pagePath;
}

async function load(pathname) {
  if (busy || !confirmDiscard()) {
    return;
  }
  setBusy(true);
  message('Loading local content...');
  try {
    const model = await request(`${route}/page?path=${encodeURIComponent(pathname)}`);
    const parsed = new DOMParser().parseFromString(model.html, 'text/html');
    const content = parsed.querySelector('main') || parsed.body;
    source = parsed;
    fullDocument = /<!doctype|<html[\s>]/i.test(model.html);
    pagePath = pathname;
    revision = model.revision;
    pageInput.value = pagePath;
    dirty = false;
    editable = null;
    await new Promise((resolve) => {
      documentFrame.onload = () => {
        if (documentFrame.contentDocument.URL !== 'about:srcdoc') {
          return;
        }
        editable = documentFrame.contentDocument.body;
        editable.contentEditable = 'false';
        editable.setAttribute('aria-label', 'Page content');
        editable.setAttribute('role', 'textbox');
        editable.setAttribute('aria-multiline', 'true');
        editable.addEventListener('input', () => {
          dirty = true;
          saveButton.disabled = busy;
          message('Unsaved local changes.');
        });
        // Paste text, not executable HTML or editor-specific markup.
        editable.addEventListener('paste', (event) => {
          event.preventDefault();
          const text = event.clipboardData.getData('text/plain');
          const selection = documentFrame.contentWindow.getSelection();
          if (!selection.rangeCount) {
            return;
          }
          const range = selection.getRangeAt(0);
          range.deleteContents();
          const node = documentFrame.contentDocument.createTextNode(text);
          range.insertNode(node);
          range.setStartAfter(node);
          range.collapse(true);
          selection.removeAllRanges();
          selection.addRange(range);
          editable.dispatchEvent(new Event('input'));
        });
        editable.addEventListener('drop', (event) => event.preventDefault());
        editable.addEventListener('click', (event) => {
          if (event.target.closest('a')) {
            event.preventDefault();
          }
        });
        resolve();
      };
      // WebKit needs allow-scripts for parent listeners; CSP still blocks authored scripts.
      documentFrame.srcdoc = `<!doctype html><html><head>
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'self'; img-src 'self' https: data:; base-uri 'none'; form-action 'none'">
        <link rel="stylesheet" href="${route}/studio.css"></head>
        <body class="authoring">${content.innerHTML}</body></html>`;
    });
    refreshPreview();
    const url = new URL(window.location);
    url.searchParams.set('path', pagePath);
    window.history.replaceState(null, '', url);
    message('Editing local content. Nothing is published by Studio.');
  } catch (error) {
    if (pagePath) {
      pageInput.value = pagePath;
    }
    message(error.message, true);
  } finally {
    setBusy(false);
  }
}

saveButton.addEventListener('click', async () => {
  if (busy || !dirty || !editable) {
    return;
  }
  setBusy(true);
  message('Saving local content...');
  try {
    const copy = source.cloneNode(true);
    const content = copy.querySelector('main') || copy.body;
    content.innerHTML = editable.innerHTML;
    const html = fullDocument
      ? `${source.doctype ? '<!doctype html>\n' : ''}${copy.documentElement.outerHTML}`
      : copy.body.innerHTML;
    const saved = await request(`${route}/page?path=${encodeURIComponent(pagePath)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-aem-studio-token': token },
      body: JSON.stringify({ html, revision }),
    });
    source = copy;
    revision = saved.revision;
    dirty = false;
    refreshPreview();
    message('Saved locally. Review the content/ diff before pushing content.');
  } catch (error) {
    message(error.message, true);
  } finally {
    setBusy(false);
  }
});

reloadButton.addEventListener('click', () => load(pagePath));
document.querySelector('#page-form').addEventListener('submit', (event) => {
  event.preventDefault();
  load(pageInput.value);
});
window.addEventListener('beforeunload', (event) => {
  if (dirty) {
    event.preventDefault();
    // eslint-disable-next-line no-param-reassign
    event.returnValue = '';
  }
});

try {
  ({ token } = await request(`${route}/session`));
  await load(new URL(window.location).searchParams.get('path') || '/');
} catch (error) {
  message(error.message, true);
}
