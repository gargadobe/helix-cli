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
import { isBlock, isSection } from './studio-model.js';
import { initBlockPicker } from './studio-blocks.js';
import { hydrateIcons } from './studio-icons.js';
import { initOutline } from './studio-outline.js';
import { initPages } from './studio-pages.js';
import { initLayout } from './studio-layout.js';
import { initAgentWorkspace } from './studio-agents.js';

const route = '/.aem/cli/studio';
const $ = (selector) => document.querySelector(selector);
const pageInput = $('#page-path');
const saveButton = $('#save');
const reloadButton = $('#reload');
const undoButton = $('#undo');
const documentFrame = $('#document');
const previewFrame = $('#preview');
const status = $('#status');
const stateBadge = $('#state');
const events = new EventTarget();
const MARK = 'data-studio-selected';
let pagePath;
let revision;
let token;
let source;
let dirty = false;
let busy = false;
let fullDocument;
let bodyWrapper;
let editable;
let selected = null;
let undoStack = [];
let changeTimer;
let toastTimer;

const emit = (type, detail) => events.dispatchEvent(new CustomEvent(type, { detail }));

function message(text, error = false) {
  status.textContent = text;
  status.classList.toggle('error', error);
  status.hidden = !text;
  clearTimeout(toastTimer);
  if (text) {
    toastTimer = setTimeout(() => {
      status.hidden = true;
    }, error ? 8000 : 3500);
  }
}

function showState() {
  const agentPage = $('#agent-page');
  if (agentPage) {
    agentPage.textContent = pagePath || 'No page open';
  }
  if (!stateBadge) {
    return;
  }
  let state = 'empty';
  if (pagePath) {
    state = dirty ? 'dirty' : 'saved';
  }
  if (busy) {
    state = 'busy';
  }
  stateBadge.dataset.state = state;
  stateBadge.textContent = {
    empty: 'No page', dirty: 'Unsaved', saved: 'Saved locally', busy: 'Working…',
  }[state];
}

function setBusy(value) {
  busy = value;
  saveButton.disabled = value || !dirty;
  reloadButton.disabled = value || !pagePath;
  documentFrame.setAttribute('aria-busy', String(value));
  if (undoButton) {
    undoButton.disabled = value || !undoStack.length;
  }
  $('#page-form button').disabled = value;
  // Controls opt in with data-idle; data-edit also needs a loaded document, and
  // data-blocked keeps a control disabled for a reason shown in its title.
  for (const control of document.querySelectorAll('[data-idle]')) {
    control.disabled = value || control.dataset.blocked === 'true'
      || ('edit' in control.dataset && !editable);
  }
  if (editable) {
    editable.contentEditable = String(!value);
  }
  showState();
}

async function request(url, options) {
  const response = await fetch(url, options);
  const body = await response.json();
  if (!response.ok) {
    throw new Error(body.message);
  }
  return body;
}

function mutate(url, method, body) {
  return request(url, {
    method,
    headers: { 'Content-Type': 'application/json', 'x-aem-studio-token': token },
    body: JSON.stringify(body || {}),
  });
}

function confirmDiscard() {
  // eslint-disable-next-line no-alert
  return !dirty || window.confirm('Discard unsaved local edits?');
}

function refreshPreview() {
  previewFrame.src = pagePath;
  const open = $('#open-preview');
  if (open) {
    open.href = pagePath;
  }
}

function markDirty() {
  dirty = true;
  saveButton.disabled = busy;
  showState();
}

function cleanHtml() {
  const copy = editable.cloneNode(true);
  copy.querySelectorAll(`[${MARK}]`).forEach((element) => element.removeAttribute(MARK));
  return copy.innerHTML;
}

function select(element, { scroll = true } = {}) {
  if (selected === element) {
    return;
  }
  selected?.removeAttribute(MARK);
  selected = element && editable?.contains(element) ? element : null;
  if (selected) {
    selected.setAttribute(MARK, '');
    if (scroll) {
      selected.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }
  emit('select', selected);
}

function changed() {
  markDirty();
  clearTimeout(changeTimer);
  emit('change');
}

/**
 * Runs a structural change as one undo step. Returning false means nothing changed.
 */
function transaction(run) {
  if (!editable) {
    return false;
  }
  const before = cleanHtml();
  const result = run();
  if (result === false) {
    return false;
  }
  undoStack.push(before);
  undoStack = undoStack.slice(-50);
  undoButton.disabled = false;
  changed();
  return result;
}

function undo() {
  if (busy || !editable || !undoStack.length) {
    return;
  }
  editable.innerHTML = undoStack.pop();
  undoButton.disabled = !undoStack.length;
  selected = null;
  emit('select', null);
  changed();
  message('Undone.');
}

// The top-level section after which new blocks or sections are inserted.
function targetSection() {
  let node = selected;
  while (node && node.parentElement !== editable) {
    node = node.parentElement;
  }
  return node || null;
}

function trackSelection() {
  const view = documentFrame.contentWindow;
  // Structural edits from the sidebar also fire selectionchange; only follow the author's caret.
  if (!view.document.hasFocus()) {
    return;
  }
  const anchor = view.getSelection()?.anchorNode;
  let node = anchor?.nodeType === 1 ? anchor : anchor?.parentElement;
  if (!node || !editable.contains(node) || node === editable) {
    return;
  }
  while (node.parentElement && !isBlock(node) && !isSection(node)) {
    node = node.parentElement;
  }
  if (node !== editable) {
    select(node, { scroll: false });
  }
}

async function save() {
  if (busy || !dirty || !editable) {
    return;
  }
  setBusy(true);
  try {
    const copy = source.cloneNode(true);
    const content = copy.querySelector('main') || copy.body;
    content.innerHTML = cleanHtml();
    let html = copy.body.innerHTML;
    if (fullDocument) {
      html = `${source.doctype ? '<!doctype html>\n' : ''}${copy.documentElement.outerHTML}`;
    } else if (bodyWrapper) {
      html = `<body>${html}</body>\n`;
    }
    const saved = await mutate(`${route}/page?path=${encodeURIComponent(pagePath)}`, 'PUT', { html, revision });
    source = copy;
    revision = saved.revision;
    dirty = false;
    refreshPreview();
    message('Saved locally to content/. Nothing is published.');
    emit('saved');
  } catch (error) {
    message(error.message, true);
  } finally {
    setBusy(false);
  }
}

function onShortcut(event) {
  if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 's') {
    event.preventDefault();
    save();
  }
}

async function load(pathname, { force = false } = {}) {
  if (busy || (!force && !confirmDiscard())) {
    return false;
  }
  setBusy(true);
  try {
    const model = await request(`${route}/page?path=${encodeURIComponent(pathname)}`);
    const parsed = new DOMParser().parseFromString(model.html, 'text/html');
    const content = parsed.querySelector('main') || parsed.body;
    // srcdoc inherits the Studio URL. Resolve media without relaxing the base-uri CSP.
    const resolveMedia = (value) => {
      try {
        const url = new URL(value, new URL(pathname, window.location.origin));
        return url.origin === window.location.origin ? `${url.pathname}${url.search}${url.hash}` : url.href;
      } catch {
        return value;
      }
    };
    for (const media of content.querySelectorAll('[src], [srcset]')) {
      if (media.hasAttribute('src')) {
        media.setAttribute('src', resolveMedia(media.getAttribute('src')));
      }
      if (media.hasAttribute('srcset')) {
        media.setAttribute('srcset', media.getAttribute('srcset').split(',').map((candidate) => {
          const [url, ...descriptor] = candidate.trim().split(/\s+/);
          return [resolveMedia(url), ...descriptor].join(' ');
        }).join(', '));
      }
    }
    source = parsed;
    fullDocument = /<!doctype|<html[\s>]/i.test(model.html);
    bodyWrapper = /^\s*<body[\s>]/i.test(model.html);
    pagePath = pathname;
    revision = model.revision;
    pageInput.value = pagePath;
    dirty = false;
    editable = null;
    selected = null;
    undoStack = [];
    await new Promise((resolve) => {
      documentFrame.onload = () => {
        if (documentFrame.contentDocument.URL !== 'about:srcdoc') {
          return;
        }
        const editorDocument = documentFrame.contentDocument;
        editable = editorDocument.body;
        editable.contentEditable = 'false';
        editable.setAttribute('aria-label', 'Page content');
        editable.setAttribute('role', 'textbox');
        editable.setAttribute('aria-multiline', 'true');
        editable.addEventListener('input', () => {
          markDirty();
          clearTimeout(changeTimer);
          changeTimer = setTimeout(() => emit('change'), 250);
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
          const node = editorDocument.createTextNode(text);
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
        editorDocument.addEventListener('selectionchange', trackSelection);
        editorDocument.addEventListener('keydown', onShortcut);
        resolve();
      };
      // WebKit needs allow-scripts for parent listeners; CSP still blocks authored scripts.
      documentFrame.srcdoc = `<!doctype html><html><head>
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'self'; img-src 'self' https: data:; base-uri 'self'; form-action 'none'">
        <link rel="stylesheet" href="${route}/studio.css"></head>
        <body class="authoring">${content.innerHTML}</body></html>`;
    });
    refreshPreview();
    const url = new URL(window.location);
    url.searchParams.set('path', pagePath);
    window.history.replaceState(null, '', url);
    emit('page', pagePath);
    return true;
  } catch (error) {
    if (pagePath) {
      pageInput.value = pagePath;
    }
    message(error.message, true);
    return false;
  } finally {
    setBusy(false);
  }
}

function clear() {
  pagePath = null;
  revision = null;
  source = null;
  editable = null;
  selected = null;
  dirty = false;
  undoStack = [];
  clearTimeout(changeTimer);
  documentFrame.onload = null;
  documentFrame.srcdoc = `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <link rel="stylesheet" href="${route}/studio.css"></head><body class="authoring welcome">
    <h1>Your next page starts here.</h1><p>Open Pages to create a local page or choose an existing one.</p>
    <p>Edits stay in your project. Nothing is published automatically.</p></body></html>`;
  previewFrame.removeAttribute('src');
  pageInput.value = '/';
  const open = $('#open-preview');
  if (open) {
    open.removeAttribute('href');
  }
  setBusy(false);
  emit('page', null);
}

function showTab(name) {
  for (const tab of document.querySelectorAll('[role="tab"]')) {
    const active = tab.id === `tab-${name}`;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    $(`#${tab.getAttribute('aria-controls')}`).hidden = !active;
  }
  $('#open-ai')?.setAttribute('aria-expanded', String(name === 'ai'));
  if (name === 'ai') {
    emit('agent-open');
    document.dispatchEvent(new CustomEvent('aem-studio:agent-open', {
      detail: { path: pagePath || null, revision: revision || null, dirty },
    }));
  }
}

function initChrome() {
  hydrateIcons();
  initLayout();
  $('#open-ai')?.addEventListener('click', () => {
    showTab('ai');
    $('#ai-heading')?.focus();
  });
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => showTab(tab.id.slice(4)));
    tab.addEventListener('keydown', (event) => {
      const step = {
        ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1,
      }[event.key];
      if (step) {
        event.preventDefault();
        const next = tabs[(index + step + tabs.length) % tabs.length];
        showTab(next.id.slice(4));
        next.focus();
      }
    });
  });
  for (const button of document.querySelectorAll('#viewport button')) {
    button.addEventListener('click', () => {
      document.querySelectorAll('#viewport button').forEach((other) => other.setAttribute('aria-pressed', String(other === button)));
      previewFrame.style.width = button.dataset.width ? `${button.dataset.width}px` : '';
    });
  }
  for (const button of document.querySelectorAll('.view-switch button')) {
    button.addEventListener('click', () => {
      document.body.dataset.view = button.dataset.view;
      document.querySelectorAll('.view-switch button').forEach((other) => {
        other.setAttribute('aria-pressed', String(other === button));
      });
    });
  }
  const run = (command, value) => {
    if (busy || !editable) {
      return;
    }
    const editorDocument = documentFrame.contentDocument;
    documentFrame.contentWindow.focus();
    editorDocument.execCommand('styleWithCSS', false, false);
    editorDocument.execCommand(command, false, value);
    changed();
  };
  for (const button of document.querySelectorAll('#format-bar [data-command]')) {
    button.dataset.idle = '';
    button.dataset.edit = '';
    // Keep the caret inside the document while using the toolbar.
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', () => {
      let value;
      if (button.dataset.command === 'createLink') {
        // eslint-disable-next-line no-alert
        value = window.prompt('Link URL (for example /about or https://example.com)');
        if (!value) {
          return;
        }
        try {
          if (!['http:', 'https:', 'mailto:', 'tel:'].includes(new URL(value, window.location.origin).protocol)) {
            throw new Error();
          }
        } catch {
          message('Use a page path, or an http, https, mailto or tel link.', true);
          return;
        }
      }
      run(button.dataset.command, value);
    });
  }
  const style = $('#format-block');
  if (style) {
    style.dataset.idle = '';
    style.dataset.edit = '';
    style.addEventListener('change', () => {
      if (style.value) {
        run('formatBlock', `<${style.value}>`);
      }
      style.value = '';
    });
  }
  undoButton?.addEventListener('click', undo);
}

saveButton.addEventListener('click', save);
reloadButton.addEventListener('click', () => pagePath && load(pagePath));
$('#page-form').addEventListener('submit', (event) => {
  event.preventDefault();
  load(pageInput.value);
});
window.addEventListener('keydown', onShortcut);
window.addEventListener('beforeunload', (event) => {
  if (dirty) {
    event.preventDefault();
    // eslint-disable-next-line no-param-reassign
    event.returnValue = '';
  }
});

const studio = {
  route,
  request,
  mutate,
  message,
  setBusy,
  select,
  changed,
  transaction,
  targetSection,
  showTab,
  refreshPreview,
  clear,
  confirmDiscard,
  open: load,
  emit,
  on: (type, listener) => events.addEventListener(type, (event) => listener(event.detail)),
  get editor() { return editable; },
  get busy() { return busy; },
  get pagePath() { return pagePath; },
  get revision() { return revision; },
  get dirty() { return dirty; },
  get selected() { return selected; },
};

try {
  initChrome();
  initAgentWorkspace(studio);
  initPages(studio);
  initOutline(studio);
  initBlockPicker(studio);
  clear();
  ({ token } = await request(`${route}/session`));
  if (!(await load(new URL(window.location).searchParams.get('path') || '/'))) {
    showTab('pages');
  }
} catch (error) {
  message(error.message, true);
}
