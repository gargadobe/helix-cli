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
import {
  blockInfo, isBlock, toDiv, toTable, usesTables,
} from './studio-model.js';
import { icon, iconButton } from './studio-icons.js';
import { toggleForm } from './studio-pages.js';

function element(tag, properties = {}, ...children) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

function existingBlock(editor, name) {
  return [...editor.querySelectorAll(':scope > div > *')]
    .find((candidate) => isBlock(candidate) && blockInfo(candidate).name === name);
}

function pagesText(usage) {
  if (!usage.length) {
    return 'Unused';
  }
  return `${usage.length} page${usage.length > 1 ? 's' : ''}`;
}

function createBlockPreview() {
  const dialog = element('dialog', { className: 'studio-dialog block-preview' });
  dialog.setAttribute('aria-labelledby', 'block-preview-title');
  const title = element('h2', { id: 'block-preview-title' });
  const status = element('p', { className: 'hint' });
  status.setAttribute('role', 'status');
  const stage = element('div', { className: 'block-preview-stage' });
  const widths = element('div', { className: 'segmented icons' });
  widths.setAttribute('role', 'group');
  widths.setAttribute('aria-label', 'Block preview width');
  for (const [width, name] of [['desktop', 'Desktop'], ['mobile', 'Mobile']]) {
    const button = iconButton(width, `${name} block preview`);
    button.setAttribute('aria-pressed', String(width === 'desktop'));
    button.addEventListener('click', () => {
      stage.dataset.width = width;
      [...widths.children].forEach((control) => control.setAttribute('aria-pressed', String(control === button)));
    });
    widths.append(button);
  }
  const reload = iconButton('refresh', 'Reload block preview');
  const close = iconButton('close', 'Close block preview');
  const tools = element('div', { className: 'block-preview-tools' }, widths, reload, close);
  const heading = element('header', { className: 'block-preview-heading' }, title, tools);
  const note = element('span', { className: 'hint', textContent: 'Preview only · nothing is installed or inserted.' });
  dialog.append(
    heading,
    element('div', { className: 'block-preview-caption' }, status),
    stage,
    element('footer', { className: 'block-preview-footer' }, note),
  );
  document.body.append(dialog);
  let frame;
  let address;
  let blockTitle;
  let source;
  let trigger;
  let timer;

  const load = () => {
    clearTimeout(timer);
    const current = element('iframe', {
      title: `${blockTitle} block example`,
      referrerPolicy: 'no-referrer',
    });
    // Examples can run their demos, but cannot open windows or navigate Studio.
    const sameOrigin = new URL(address).origin === window.location.origin;
    current.setAttribute('sandbox', sameOrigin ? 'allow-scripts' : 'allow-scripts allow-same-origin');
    status.textContent = `Loading ${source} example…`;
    stage.setAttribute('aria-busy', 'true');
    current.addEventListener('load', () => {
      if (frame !== current || !dialog.open) {
        return;
      }
      clearTimeout(timer);
      stage.setAttribute('aria-busy', 'false');
      status.textContent = `${source} example · separate from your document`;
    });
    current.addEventListener('error', () => {
      if (frame === current && dialog.open) {
        clearTimeout(timer);
        stage.setAttribute('aria-busy', 'false');
        status.textContent = 'Could not load the example. Check your connection and use Reload block preview.';
      }
    });
    current.src = address;
    frame = current;
    stage.replaceChildren(current);
    timer = setTimeout(() => {
      if (frame === current && dialog.open) {
        stage.setAttribute('aria-busy', 'false');
        status.textContent = 'The example is taking longer to load. You can retry with Reload block preview.';
      }
    }, 15000);
  };
  close.addEventListener('click', () => dialog.close());
  reload.addEventListener('click', load);
  dialog.addEventListener('close', () => {
    if (dialog.open) {
      return;
    }
    clearTimeout(timer);
    frame = null;
    stage.replaceChildren();
    if (trigger?.isConnected) {
      trigger.focus({ preventScroll: true });
    }
  });
  return (block, control) => {
    const url = new URL(block.exampleUrl, window.location.href);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      return;
    }
    address = url.href;
    blockTitle = block.title;
    source = block.inBlocksUI ? 'Blocks UI' : 'Adobe collection';
    trigger = control;
    title.textContent = `${block.title} preview`;
    stage.dataset.width = 'desktop';
    widths.firstElementChild.setAttribute('aria-pressed', 'true');
    widths.lastElementChild.setAttribute('aria-pressed', 'false');
    dialog.showModal();
    load();
    close.focus();
  };
}

// eslint-disable-next-line import/prefer-default-export
export function initBlockPicker(studio) {
  const list = document.querySelector('#block-list');
  if (!list) {
    return;
  }
  const search = document.querySelector('#block-search');
  const feedback = document.querySelector('#block-feedback');
  const refreshButton = document.querySelector('#block-refresh');
  const target = document.querySelector('#insert-target');
  const createForm = document.querySelector('#new-block-form');
  const createInput = document.querySelector('#new-block-name');
  const createToggle = document.querySelector('#new-block-toggle');
  const showPreview = createBlockPreview();
  let blocks = [];
  let filter = 'all';
  let collectionError = null;
  let generation = 0;
  createForm.querySelector('button').dataset.idle = '';
  createToggle?.addEventListener('click', () => toggleForm(createToggle, createForm));

  const say = (text) => {
    feedback.textContent = text;
  };

  const describeTarget = () => {
    if (!target) {
      return;
    }
    const section = studio.targetSection();
    const sections = studio.editor ? [...studio.editor.children] : [];
    target.lastElementChild.textContent = section
      ? `Inserts after section ${sections.indexOf(section) + 1}`
      : 'Inserts at the end of the page';
  };

  const run = async (task) => {
    if (studio.busy) {
      return;
    }
    studio.setBusy(true);
    try {
      await task();
    } catch (error) {
      studio.message(error.message, true);
    } finally {
      studio.setBusy(false);
    }
  };

  const install = async (block) => {
    studio.message(`Installing ${block.title}…`);
    const installed = await studio.mutate(`${studio.route}/blocks/${block.name}/install`, 'POST', {
      source: block.inBlocksUI ? 'blocks-ui' : 'collection',
    });
    Object.assign(block, installed, { usage: block.usage });
    studio.refreshPreview();
  };

  const insert = (block) => run(async () => {
    const editor = studio.editor;
    if (!editor) {
      throw new Error('Open a page before inserting blocks.');
    }
    let installed = false;
    if (!block.inProject) {
      await install(block);
      installed = true;
    }
    let node = existingBlock(editor, block.name)?.cloneNode(true);
    let note = node ? 'Copied from this page.' : '';
    if (!node) {
      const sourceName = !block.usage.length
        ? (block.sampleSource || (block.inCollection ? 'collection' : 'project')) : 'project';
      const sample = await studio.mutate(`${studio.route}/blocks/${block.name}/sample`, 'POST', { source: sourceName, page: studio.pagePath });
      node = new DOMParser().parseFromString(sample.html, 'text/html').body.firstElementChild;
      if (sample.starter) {
        note = 'Starter content: replace it with your own.';
      } else {
        note = sample.from ? `Copied from ${sample.from}.`
          : `Sample content from ${sample.source === 'blocks-ui' ? 'Blocks UI' : 'the Adobe block collection'}.`;
      }
    }
    if (!node) {
      throw new Error('The block sample is empty.');
    }
    const doc = editor.ownerDocument;
    node = doc.importNode(node, true);
    node.removeAttribute('id');
    node.removeAttribute('data-studio-selected');
    node.querySelectorAll('[id], [data-studio-selected]').forEach((child) => {
      child.removeAttribute('id');
      child.removeAttribute('data-studio-selected');
    });
    const shaped = usesTables(editor) ? toTable(node, doc) : toDiv(node, doc);
    const placed = studio.transaction(() => {
      const section = doc.createElement('div');
      section.append(shaped);
      const after = studio.targetSection();
      if (after) {
        after.after(section);
      } else {
        editor.append(section);
      }
      return shaped;
    });
    if (!placed) {
      throw new Error('Open a page before inserting blocks.');
    }
    studio.select(placed);
    // eslint-disable-next-line no-use-before-define
    render();
    studio.message(`${installed ? `Installed blocks/${block.name}/. ` : ''}${block.title} inserted. ${note}`);
  });

  const remove = async (block) => {
    if (studio.busy || !(await studio.confirm({
      title: 'Delete this block?',
      description: `The JavaScript and CSS in blocks/${block.name}/ will be deleted. This cannot be undone in Studio.`,
      confirmLabel: 'Delete block',
      danger: true,
    }))) {
      return;
    }
    run(async () => {
      await studio.mutate(`${studio.route}/blocks/${block.name}`, 'DELETE');
      studio.message(`Removed blocks/${block.name}/.`);
      // eslint-disable-next-line no-use-before-define
      await load();
    });
  };

  const control = (button, onClick, { blocked = '', edit = false } = {}) => {
    const node = button;
    node.dataset.idle = '';
    if (edit) {
      node.dataset.edit = '';
    }
    if (blocked) {
      node.dataset.blocked = 'true';
      node.dataset.tip = blocked;
    }
    node.disabled = studio.busy || !!blocked || (edit && !studio.editor);
    node.addEventListener('click', onClick);
    return node;
  };

  const textButton = (text, className, iconName) => {
    const node = element('button', { type: 'button', className: `with-text ${className}` });
    if (iconName) {
      node.append(icon(iconName));
    }
    node.append(text);
    return node;
  };

  const link = (iconName, label, href, external = true) => {
    const node = element('a', { href, className: 'icon-button' }, icon(iconName));
    node.setAttribute('aria-label', label);
    node.dataset.tip = label;
    if (external) {
      Object.assign(node, { target: '_blank', rel: 'noopener noreferrer' });
    }
    return node;
  };

  const badge = (block) => {
    if (block.system) {
      return element('span', { className: 'badge', textContent: 'Site-wide' });
    }
    if (block.inBlocksUI) {
      return element('span', { className: 'badge collection', textContent: 'Blocks UI' });
    }
    if (block.inProject) {
      return element('span', { className: 'badge project', textContent: block.origin === 'collection' ? 'Installed' : 'Project' });
    }
    return element('span', { className: 'badge collection', textContent: 'Collection' });
  };

  const render = () => {
    const query = search.value.trim().toLowerCase();
    const visible = blocks.filter((block) => (filter === 'all'
      || (filter === 'project' && block.inProject)
      || (filter === 'collection' && block.inCollection)
      || (filter === 'blocks-ui' && block.inBlocksUI))
      && `${block.name} ${block.description}`.toLowerCase().includes(query));
    list.replaceChildren(...visible.map((block) => {
      const tools = element('div', { className: 'card-tools' });
      if (block.exampleUrl) {
        const preview = textButton('Preview', 'quiet block-preview-trigger', 'eye');
        preview.setAttribute('aria-label', `Preview ${block.title}`);
        preview.setAttribute('aria-haspopup', 'dialog');
        preview.addEventListener('click', () => showPreview(block, preview));
        tools.append(preview);
      }
      if (block.editorUrl) {
        tools.append(link('code', 'Open code in VS Code', block.editorUrl, false));
      } else if (block.sourceUrl) {
        tools.append(link('code', 'View source on GitHub', block.sourceUrl));
      }
      if (block.inProject && !block.system) {
        const reason = block.usage.length ? `Used on ${block.usage.join(', ')}` : '';
        tools.append(control(iconButton('delete', `Remove ${block.title} from project`), () => remove(block), { blocked: reason }));
      }
      if (block.system) {
        // Header and footer render on every page from the /nav and /footer fragments.
        const fragment = block.name === 'header' ? '/nav' : '/footer';
        tools.append(control(textButton(`Edit ${fragment}`, 'quiet'), () => studio.open(fragment)));
      } else {
        if (!block.inProject) {
          tools.append(control(iconButton('download', 'Install without inserting'), () => run(async () => {
            await install(block);
            studio.message(`Installed blocks/${block.name}/.`);
            render();
          }), { blocked: block.conflict }));
        }
        const insertButton = control(textButton('Insert', 'primary small', 'add'), () => insert(block), { edit: true, blocked: block.conflict });
        insertButton.dataset.tip = block.conflict || (block.inProject ? `Insert ${block.title}`
          : `Install from ${block.inBlocksUI ? 'Blocks UI' : 'the Adobe collection'} and insert`);
        tools.append(insertButton);
      }
      const meta = element('small', { className: 'meta', textContent: pagesText(block.usage) });
      if (block.usage.length) {
        meta.title = block.usage.join('\n');
      }
      const card = element(
        'li',
        { className: 'card' },
        element('div', { className: 'card-head' }, icon('block'), element('strong', { textContent: block.title }), badge(block)),
        element('p', { textContent: block.description }),
        ...(block.conflict ? [element('p', { className: 'hint', textContent: block.conflict })] : []),
        element('div', { className: 'card-foot' }, meta, tools),
      );
      card.dataset.name = block.name;
      return card;
    }));
    if (!visible.length) {
      list.append(element('li', { className: 'empty', textContent: blocks.length ? 'No blocks match.' : 'No blocks yet.' }));
    }
  };

  const load = async () => {
    generation += 1;
    const current = generation;
    say('Loading blocks…');
    refreshButton.disabled = true;
    try {
      if (filter === 'blocks-ui') {
        const result = await studio.request(`${studio.route}/blocks?source=blocks-ui`);
        if (current !== generation) {
          return;
        }
        ({ blocks, collectionError } = result);
        render();
        say(`${blocks.length} Blocks UI blocks · Distribution license pending approval. Header, footer and forms are not included.${collectionError ? ` ${collectionError}` : ''}`);
        return;
      }
      const local = await studio.request(`${studio.route}/blocks?source=project`);
      if (current !== generation) {
        return;
      }
      ({ blocks } = local);
      render();
      say(`${blocks.length} in project · Checking Adobe collection…`);
      const result = await studio.request(`${studio.route}/blocks`);
      if (current !== generation) {
        return;
      }
      ({ blocks, collectionError } = result);
      render();
      const installed = blocks.filter((block) => block.inProject).length;
      say(`${installed} in project · ${blocks.length - installed} in collection${collectionError ? `. ${collectionError}` : ''}`);
    } catch (error) {
      if (current === generation) {
        say(`${error.message} Use Refresh to retry.`);
      }
    } finally {
      if (current === generation) {
        refreshButton.disabled = false;
      }
    }
  };

  const options = [...document.querySelectorAll('#block-filter button')];
  options.forEach((option) => option.addEventListener('click', () => {
    const changedSource = (filter === 'blocks-ui') !== (option.dataset.filter === 'blocks-ui');
    filter = option.dataset.filter;
    options.forEach((other) => other.setAttribute('aria-pressed', String(other === option)));
    if (changedSource) {
      blocks = [];
      load();
    }
    render();
  }));
  createForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const name = createInput.value.trim().toLowerCase();
    run(async () => {
      await studio.mutate(`${studio.route}/blocks`, 'POST', { name });
      createInput.value = '';
      await load();
      toggleForm(createToggle, createForm, false);
      studio.message(`Created blocks/${name}/. Style it in ${name}.css.`);
      search.value = name;
      render();
    });
  });
  refreshButton.addEventListener('click', load);
  search.addEventListener('input', render);
  studio.on('select', describeTarget);
  studio.on('page', describeTarget);
  studio.on('change', describeTarget);
  studio.on('saved', load);
  studio.on('project-changed', load);
  load();
}
