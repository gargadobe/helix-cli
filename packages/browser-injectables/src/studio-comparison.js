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

const TAGS = new Set(('div p h1 h2 h3 h4 h5 h6 ul ol li table thead tbody tfoot tr th td '
  + 'picture img a strong b em i u s del ins blockquote pre code br hr span dl dt dd '
  + 'section figure figcaption sup sub small mark').split(' '));
const ATTRIBUTES = new Set(['class', 'alt', 'title', 'colspan', 'rowspan']);

function authoringDocument(html, file) {
  const template = document.createElement('template');
  template.innerHTML = html;
  const content = template.content.querySelector('main') || template.content;
  for (const element of content.querySelectorAll('*')) {
    if (!TAGS.has(element.localName)) {
      element.remove();
    } else {
      for (const attribute of [...element.attributes]) {
        let keep = ATTRIBUTES.has(attribute.name);
        if (element.localName === 'img' && attribute.name === 'src') {
          try {
            const url = new URL(attribute.value, new URL(`/${file}`, window.location.origin));
            if (url.protocol === 'https:' || url.origin === window.location.origin
              || /^data:image\/(?:png|jpeg|gif|webp|avif);/i.test(url.href)) {
              element.setAttribute('src', url.href);
              keep = true;
            }
          } catch {
            // Invalid or active media URLs are not part of a static comparison.
          }
        }
        if (!keep) {
          element.removeAttribute(attribute.name);
        }
      }
    }
  }
  const body = document.createElement('body');
  body.className = 'authoring comparison-authoring';
  body.append(...content.childNodes);
  const sheet = document.createElement('link');
  sheet.rel = 'stylesheet';
  sheet.href = new URL('./studio.css', import.meta.url).href;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src ${sheet.href}; img-src ${window.location.origin} https: data:; base-uri 'none'; form-action 'none'">
${sheet.outerHTML}</head>${body.outerHTML}</html>`;
}

// eslint-disable-next-line import/prefer-default-export
export function createContentComparison(studio) {
  const pane = document.querySelector('#preview')?.closest('.pane');
  if (!pane) {
    return null;
  }
  const label = pane.getAttribute('aria-label');
  const region = document.createElement('section');
  region.className = 'content-comparison';
  region.setAttribute('aria-label', 'Content comparison');
  region.hidden = true;
  const header = document.createElement('div');
  header.className = 'pane-heading';
  const title = document.createElement('h2');
  title.className = 'pane-title';
  title.textContent = 'Content comparison';
  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'quiet';
  closeButton.textContent = 'Back to preview';
  header.append(title, closeButton);
  const context = document.createElement('div');
  context.className = 'comparison-context';
  const pathname = document.createElement('strong');
  const notice = document.createElement('span');
  notice.textContent = 'Saved versions only · read-only';
  context.append(pathname, notice);
  const columns = document.createElement('div');
  columns.className = 'comparison-columns';
  region.append(header, context, columns);
  pane.append(region);
  let generation = 0;
  let activeFile;
  let opener;

  const close = (restoreFocus = true) => {
    generation += 1;
    activeFile = null;
    region.hidden = true;
    columns.replaceChildren();
    pane.classList.remove('comparing');
    if (label) {
      pane.setAttribute('aria-label', label);
    } else {
      pane.removeAttribute('aria-label');
    }
    if (restoreFocus && opener?.isConnected) {
      opener.focus({ preventScroll: true });
    }
  };
  closeButton.addEventListener('click', () => close());
  const status = (text) => {
    const message = document.createElement('p');
    message.className = 'comparison-empty';
    message.setAttribute('role', 'status');
    message.textContent = text;
    return message;
  };
  const version = (heading, detail, html, state, file, before) => {
    const article = document.createElement('section');
    article.className = 'comparison-version';
    const bar = document.createElement('div');
    bar.className = 'comparison-version-heading';
    const name = document.createElement('h3');
    name.textContent = heading;
    const description = document.createElement('p');
    description.textContent = detail;
    bar.append(name, description);
    article.append(bar);
    if (state === 'present') {
      const frame = document.createElement('iframe');
      frame.title = `${heading} authoring content`;
      frame.setAttribute('sandbox', 'allow-same-origin');
      frame.referrerPolicy = 'no-referrer';
      frame.srcdoc = authoringDocument(html, file);
      article.append(frame);
    } else {
      let text = before ? 'No earlier version is available.' : 'This page was deleted locally.';
      if (before && state === 'unreviewed') {
        text = 'The DA version has not been loaded. Connect DA and review this file to compare it.';
      } else if (before && state === 'missing') {
        text = 'This page does not exist in DA yet.';
      }
      article.append(status(text));
    }
    return article;
  };
  const show = async (file, focus = true) => {
    generation += 1;
    const current = generation;
    activeFile = file;
    if (focus) {
      opener = document.activeElement;
    }
    pathname.textContent = file;
    region.hidden = false;
    pane.classList.add('comparing');
    pane.setAttribute('aria-label', 'Content comparison');
    columns.replaceChildren(status('Loading saved authoring versions…'));
    region.setAttribute('aria-busy', 'true');
    if (focus) {
      document.querySelector('.view-switch [data-view="preview"]')?.click();
      closeButton.focus({ preventScroll: true });
      if (window.matchMedia('(max-width: 760px)').matches) {
        region.scrollIntoView({ block: 'start' });
      }
    }
    try {
      const result = await studio.request(`${studio.route}/changes/diff?target=content&path=${encodeURIComponent(file)}`);
      if (current !== generation) {
        return;
      }
      if (result.binary) {
        columns.replaceChildren(status('This file cannot be shown as an authoring document. Review it in your editor.'));
      } else {
        columns.replaceChildren(
          version(
            'Before',
            result.baseline,
            result.before,
            result.beforeState || (result.before ? 'present' : 'unavailable'),
            file,
            true,
          ),
          version(
            'Saved locally',
            'Your saved content',
            result.after,
            result.afterState || (result.after ? 'present' : 'missing'),
            file,
            false,
          ),
        );
      }
    } catch (error) {
      if (current === generation) {
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.textContent = 'Retry comparison';
        retry.addEventListener('click', () => show(file));
        columns.replaceChildren(status(error.message), retry);
      }
    } finally {
      if (current === generation) {
        region.setAttribute('aria-busy', 'false');
      }
    }
  };
  return { show, close, refresh: () => activeFile && show(activeFile, false) };
}
