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
  const summary = document.querySelector('#page-summary');
  const count = document.querySelector('#page-count');
  const refreshButton = document.querySelector('#page-refresh');
  let pages = [];
  let generation = 0;
  form.querySelector('button').dataset.idle = '';
  toggle.addEventListener('click', () => toggleForm(toggle, form));

  const render = () => {
    const query = search.value.trim().toLowerCase();
    const visible = pages.filter((page) => `${page.title} ${page.path}`.toLowerCase().includes(query));
    if (count) {
      count.textContent = pages.length;
    }
    if (summary) {
      summary.textContent = query ? `${visible.length} of ${pages.length} pages`
        : `${pages.length} local page${pages.length === 1 ? '' : 's'} in content/`;
    }
    list.replaceChildren(...visible.map((page) => {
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
      const title = document.createElement('strong');
      title.textContent = pages.length ? 'No matching pages' : 'No local pages yet';
      const hint = document.createElement('span');
      hint.textContent = pages.length ? 'Try another title or path.' : 'Create a document to start editing this site.';
      const action = document.createElement('button');
      action.type = 'button';
      action.className = 'quiet';
      action.textContent = pages.length ? 'Clear search' : 'Create page';
      action.addEventListener('click', () => {
        if (pages.length) {
          search.value = '';
          render();
          search.focus();
        } else {
          toggleForm(toggle, form, true);
        }
      });
      empty.append(title, hint, action);
      list.append(empty);
    }
  };

  const refresh = async () => {
    generation += 1;
    const current = generation;
    list.setAttribute('aria-busy', 'true');
    if (refreshButton) {
      refreshButton.disabled = true;
    }
    try {
      const result = await studio.request(`${studio.route}/pages`);
      if (current !== generation) {
        return;
      }
      ({ pages } = result);
      render();
    } catch (error) {
      if (current === generation) {
        if (summary) {
          summary.textContent = 'Pages unavailable. Use Refresh pages to try again.';
        }
        studio.message(error.message, true);
      }
    } finally {
      if (current === generation) {
        list.setAttribute('aria-busy', 'false');
        if (refreshButton) {
          refreshButton.disabled = studio.busy;
        }
      }
    }
  };

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (studio.busy || !(await studio.confirmDiscard()) || studio.busy) {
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
    const { revision } = studio;
    if (studio.busy || !target || !(await studio.confirm({
      title: 'Delete this page?',
      description: `${target} will be deleted from content/, including any unsaved changes. This cannot be undone in Studio.`,
      confirmLabel: 'Delete page',
      danger: true,
    })) || studio.busy || studio.pagePath !== target) {
      return;
    }
    studio.setBusy(true);
    let removed = false;
    try {
      await studio.mutate(`${studio.route}/page?path=${encodeURIComponent(target)}`, 'DELETE', { revision });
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
  refreshButton?.addEventListener('click', refresh);
  studio.on('page', render);
  studio.on('saved', refresh);
  studio.on('project-changed', refresh);
  refresh();
}
