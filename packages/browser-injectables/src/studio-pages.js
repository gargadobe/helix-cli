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
import { icon, iconButton } from './studio-icons.js';

export function toggleForm(toggle, panel, open = panel.hidden) {
  const form = panel;
  form.hidden = !open;
  toggle.setAttribute('aria-expanded', String(open));
  if (open) {
    form.querySelector('input')?.focus();
  }
}

export function normalizePath(value) {
  const trimmed = value.trim().toLowerCase().replace(/\s+/g, '-').replace(/\.html$/, '');
  return `/${trimmed.replace(/^\/+/, '')}`;
}

// eslint-disable-next-line import/prefer-default-export
export function initPages(studio) {
  const list = document.querySelector('#page-list');
  if (!list) {
    return;
  }
  const search = document.querySelector('#page-search');
  const form = document.querySelector('#new-page-form');
  const input = document.querySelector('#new-page-path');
  const copy = document.querySelector('#new-page-copy');
  const toggle = document.querySelector('#new-page-toggle');
  let pages = [];
  form.querySelector('button').dataset.idle = '';
  toggle.addEventListener('click', () => toggleForm(toggle, form));

  const render = () => {
    const query = search.value.trim().toLowerCase();
    list.replaceChildren(...pages
      .filter((page) => `${page.title} ${page.path}`.toLowerCase().includes(query))
      .map((page) => {
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'select';
        button.dataset.idle = '';
        button.disabled = studio.busy;
        const current = page.path === studio.pagePath;
        if (current) {
          button.setAttribute('aria-current', 'page');
        }
        const text = document.createElement('span');
        text.className = 'label';
        const title = document.createElement('span');
        title.textContent = page.title;
        const detail = document.createElement('small');
        detail.textContent = page.fragment ? `${page.path} · on every page` : page.path;
        text.append(title, detail);
        button.append(icon(page.fragment ? 'section' : 'pages'), text);
        button.addEventListener('click', () => studio.open(page.path));
        item.append(button);
        if (current) {
          const del = iconButton('delete', `Delete ${page.path}`, { className: 'row-action' });
          del.dataset.idle = '';
          del.dataset.edit = '';
          del.disabled = studio.busy;
          // eslint-disable-next-line no-use-before-define
          del.addEventListener('click', remove);
          item.append(del);
        }
        return item;
      }));
    if (!list.children.length) {
      const empty = document.createElement('li');
      empty.className = 'empty';
      empty.textContent = pages.length ? 'No pages match.' : 'No local pages yet. Use + to create one.';
      list.append(empty);
    }
  };

  const refresh = async () => {
    try {
      ({ pages } = await studio.request(`${studio.route}/pages`));
      render();
    } catch (error) {
      studio.message(error.message, true);
    }
  };

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (studio.busy || !studio.confirmDiscard()) {
      return;
    }
    const target = normalizePath(input.value);
    studio.setBusy(true);
    let created = false;
    try {
      await studio.mutate(`${studio.route}/pages`, 'POST', {
        path: target,
        ...(copy.checked && studio.pagePath ? { from: studio.pagePath } : {}),
      });
      created = true;
      input.value = '';
      copy.checked = false;
      toggleForm(toggle, form, false);
    } catch (error) {
      studio.message(error.message, true);
    } finally {
      studio.setBusy(false);
    }
    if (created) {
      await studio.open(target, { force: true });
      studio.showTab('outline');
      await refresh();
    }
  });

  async function remove() {
    const target = studio.pagePath;
    // eslint-disable-next-line no-alert
    if (studio.busy || !target || !window.confirm(`Delete ${target} from content/? Unsaved edits are discarded too.`)) {
      return;
    }
    studio.setBusy(true);
    let removed = false;
    try {
      await studio.mutate(`${studio.route}/page?path=${encodeURIComponent(target)}`, 'DELETE', { revision: studio.revision });
      removed = true;
    } catch (error) {
      studio.message(error.message, true);
    } finally {
      studio.setBusy(false);
    }
    if (removed) {
      await refresh();
      const next = pages.find((page) => !page.fragment) || pages[0];
      studio.clear();
      if (!next || !(await studio.open(next.path, { force: true }))) {
        studio.message(`Deleted ${target}. Create a page to continue editing.`);
      } else {
        studio.message(`Deleted ${target}.`);
      }
    }
  }

  search.addEventListener('input', render);
  studio.on('page', render);
  studio.on('saved', refresh);
  studio.on('project-changed', refresh);
  refresh();
}
