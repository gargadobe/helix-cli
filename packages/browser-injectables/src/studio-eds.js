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
import { icon } from './studio-icons.js';

export function createEdsActions() {
  const region = document.createElement('div');
  region.className = 'eds-actions';
  region.setAttribute('role', 'group');
  region.setAttribute('aria-label', 'EDS delivery for the open page');
  for (const [action, label] of [['preview', 'EDS Preview'], ['publish', 'Publish']]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.dataset.edsAction = action;
    button.dataset.idle = '';
    button.dataset.edit = '';
    button.dataset.blocked = 'true';
    button.disabled = true;
    region.append(button);
  }
  const open = document.createElement('a');
  open.dataset.edsOpen = '';
  open.className = 'icon-button';
  open.setAttribute('aria-label', 'Open EDS preview');
  open.dataset.tip = 'Open EDS preview';
  open.append(icon('external'));
  open.target = '_blank';
  open.rel = 'noopener';
  open.hidden = true;
  region.append(open);
  return region;
}

export function initEds(studio) {
  const context = document.querySelector('#page-delivery');
  if (!context) {
    return;
  }
  context.append(createEdsActions());
  let configuration = {};
  let busy = false;
  let running;
  let resultPage;
  const update = () => {
    const live = document.querySelector('#open-preview');
    if (live) {
      live.hidden = !configuration.liveOrigin || !studio.pagePath;
      if (!live.hidden) {
        const url = new URL(studio.pagePath, configuration.liveOrigin);
        url.searchParams.set('_studio', window.crypto.randomUUID());
        live.href = url.href;
      } else {
        live.removeAttribute('href');
      }
    }
    for (const button of document.querySelectorAll('[data-eds-action]')) {
      const blocked = busy || studio.dirty || !studio.pagePath || !configuration.available;
      button.dataset.blocked = String(blocked);
      button.disabled = studio.busy || blocked;
      button.textContent = busy && button.dataset.edsAction === running
        ? `${running === 'publish' ? 'Publishing' : 'Previewing'}…`
        : { preview: 'EDS Preview', publish: 'Publish' }[button.dataset.edsAction];
      button.title = configuration.reason || (studio.dirty
        ? 'Save and push your changes to DA first.'
        : `Open page: ${studio.pagePath || 'none'}. Uses DA source; push local changes to DA first.`);
    }
    for (const link of document.querySelectorAll('[data-eds-open]')) {
      link.hidden = !resultPage || resultPage.path !== studio.pagePath;
      if (!link.hidden) {
        link.href = resultPage.url;
        const label = resultPage.action === 'publish' ? 'Open live page' : 'Open EDS preview';
        link.setAttribute('aria-label', label);
        link.dataset.tip = label;
      }
    }
    for (const label of document.querySelectorAll('[data-eds-page]')) {
      label.textContent = `EDS delivery · open page: ${studio.pagePath || 'none'}`;
    }
  };
  document.addEventListener('click', async (event) => {
    const link = event.target.closest('[data-eds-open], #open-preview');
    if (link && !link.hidden) {
      const url = new URL(link.href);
      url.searchParams.set('_studio', window.crypto.randomUUID());
      link.href = url.href;
      return;
    }
    const button = event.target.closest('[data-eds-action]');
    if (!button || button.disabled || busy || studio.dirty || studio.busy) {
      return;
    }
    const action = button.dataset.edsAction;
    const page = { path: studio.pagePath, revision: studio.revision };
    const origin = action === 'publish' ? configuration.liveOrigin : configuration.previewOrigin;
    if (action === 'publish' && !await studio.confirm({
      title: 'Publish this page live?',
      description: `${origin}${page.path} will become public. Studio will refresh EDS preview from DA first, then publish that version. This does not upload local edits or publish other pages.`,
      confirmLabel: 'Publish live',
      danger: true,
    })) {
      return;
    }
    if (busy || studio.dirty || studio.busy || studio.pagePath !== page.path
      || studio.revision !== page.revision) {
      return;
    }
    busy = true;
    running = action;
    update();
    let popup;
    try {
      popup = window.open('about:blank', '_blank');
      if (popup) {
        popup.opener = null;
        popup.document.title = action === 'publish' ? 'Publishing EDS page' : 'Updating EDS preview';
        popup.document.body.textContent = 'Waiting for EDS to confirm the operation…';
      }
    } catch {
      popup = null;
    }
    try {
      const result = await studio.mutate(`${studio.route}/eds/${action}`, 'POST', {
        ...page, ...(action === 'publish' ? { confirm: true } : {}),
      });
      const url = new URL(result.url);
      if (url.origin !== origin || url.pathname !== new URL(page.path, origin).pathname
        || url.username || url.password) {
        throw new Error('EDS responded with an unexpected page address.');
      }
      url.search = '';
      url.hash = '';
      url.searchParams.set('_studio', window.crypto.randomUUID());
      resultPage = { path: page.path, url: url.href, action };
      if (popup && !popup.closed) {
        popup.location.replace(url.href);
      }
      if (studio.pagePath === page.path) {
        studio.refreshPreview();
      }
      studio.message(result.message);
    } catch (error) {
      popup?.close();
      studio.message(error.message, true);
    } finally {
      busy = false;
      update();
    }
  });
  for (const event of ['page', 'dirty', 'saved', 'changes-refreshed', 'preview-refreshed']) {
    studio.on(event, update);
  }
  studio.request(`${studio.route}/eds`).then((result) => {
    configuration = result;
    update();
  }).catch((error) => {
    configuration = { reason: error.message };
    update();
  });
}
