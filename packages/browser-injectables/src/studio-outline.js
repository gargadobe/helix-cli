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
import {
  addColumn, addRow, blockInfo, columnCount, excerpt, isBlock, isSection, removeColumn,
  rowsOf, sectionStyle, setBlockInfo, setSectionStyle, toBlockName, toTitle, usesTables,
} from './studio-model.js';
import { icon, iconButton } from './studio-icons.js';

const MARK = 'data-studio-selected';

function element(tag, properties = {}, ...children) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

function label(node) {
  if (isBlock(node)) {
    const { name, variants } = blockInfo(node);
    return `${toTitle(name || 'block')}${variants.length ? ` (${variants.join(', ')})` : ''}`;
  }
  if (isSection(node)) {
    return `Section ${[...node.parentElement.children].filter(isSection).indexOf(node) + 1}`;
  }
  return excerpt(node, 36);
}

export function move(node, step) {
  const sibling = step < 0 ? node.previousElementSibling : node.nextElementSibling;
  if (sibling) {
    sibling[step < 0 ? 'before' : 'after'](node);
    return true;
  }
  if (isBlock(node)) {
    // Blocks at the edge of a section move into the neighbouring section.
    const section = node.parentElement;
    const neighbour = step < 0 ? section.previousElementSibling : section.nextElementSibling;
    if (isSection(neighbour)) {
      neighbour[step < 0 ? 'append' : 'prepend'](node);
      if (!section.children.length && !section.textContent.trim()) {
        section.remove();
      }
      return true;
    }
  }
  return false;
}

export function duplicate(node) {
  const copy = node.cloneNode(true);
  copy.removeAttribute(MARK);
  copy.querySelectorAll(`[${MARK}]`).forEach((child) => child.removeAttribute(MARK));
  node.after(copy);
  return copy;
}

export function initOutline(studio) {
  const outline = document.querySelector('#outline');
  if (!outline) {
    return;
  }
  const inspector = document.querySelector('#inspector');
  const addSection = document.querySelector('#add-section');
  addSection.dataset.idle = '';
  addSection.dataset.edit = '';

  const action = (name, title, run, text = '') => {
    const button = iconButton(name, title);
    if (text) {
      button.append(text);
      button.classList.add('with-text');
      delete button.dataset.tip;
    }
    button.dataset.idle = '';
    button.dataset.edit = '';
    button.disabled = studio.busy;
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      if (studio.busy) {
        return;
      }
      const result = studio.transaction(run);
      if (result === false) {
        return;
      }
      // Nodes live in the editor iframe, so instanceof checks against this window fail.
      studio.select(result?.nodeType === 1 ? result : null);
      // eslint-disable-next-line no-use-before-define
      refresh();
    });
    return button;
  };

  const structureActions = (node) => {
    const name = label(node);
    return element(
      'span',
      { className: 'actions' },
      action('up', `Move ${name} up`, () => move(node, -1) && node),
      action('down', `Move ${name} down`, () => move(node, 1) && node),
      action('duplicate', `Duplicate ${name}`, () => duplicate(node)),
      action('delete', `Delete ${name}`, () => {
        node.remove();
        studio.message(`Deleted ${name}. Use Undo to restore it.`);
        return null;
      }),
    );
  };

  const item = (node, className, extra) => {
    const li = element('li', { className });
    const text = element('span', { className: 'label' }, element('span', { textContent: label(node) }));
    if (extra) {
      text.append(element('small', { textContent: extra }));
    }
    const button = element('button', { type: 'button', className: 'select' }, icon(className), text);
    if (studio.selected === node) {
      button.setAttribute('aria-current', 'true');
    }
    button.addEventListener('click', () => studio.select(node));
    li.append(button);
    return li;
  };

  const render = () => {
    const editor = studio.editor;
    outline.replaceChildren();
    if (!editor) {
      return;
    }
    for (const node of editor.children) {
      if (isSection(node)) {
        const style = sectionStyle(node);
        const li = item(node, 'section', style ? `Style: ${style}` : '');
        li.append(structureActions(node));
        const children = element('ol');
        let text = [];
        const flush = () => {
          if (text.length) {
            const first = text[0];
            const entry = item(first, 'text', '');
            entry.querySelector('.label > span').textContent = excerpt(first, 34) || 'Text';
            children.append(entry);
            text = [];
          }
        };
        for (const child of node.children) {
          if (isBlock(child)) {
            flush();
            const entry = item(child, 'block', excerpt(child, 30));
            entry.append(structureActions(child));
            children.append(entry);
          } else {
            text.push(child);
          }
        }
        flush();
        li.append(children);
        outline.append(li);
      } else {
        outline.append(item(node, 'text', ''));
      }
    }
    if (!outline.children.length) {
      outline.append(element('li', { className: 'empty', textContent: 'Empty page. Add a section or insert a block.' }));
    }
  };

  const field = (text, value, apply, placeholder = '') => {
    const id = `inspector-${text.toLowerCase().replace(/\W+/g, '-')}`;
    const input = element('input', { id, value, placeholder });
    input.dataset.idle = '';
    input.dataset.edit = '';
    const submit = iconButton('check', `Apply ${text.toLowerCase()}`);
    submit.type = 'submit';
    submit.dataset.idle = '';
    submit.dataset.edit = '';
    const form = element(
      'form',
      { className: 'field' },
      element('label', { htmlFor: id, textContent: text }),
      input,
      submit,
    );
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (!studio.busy && studio.transaction(() => apply(input.value)) !== false) {
        // eslint-disable-next-line no-use-before-define
        refresh();
      }
    });
    return form;
  };

  const inspect = () => {
    const node = studio.selected;
    inspector.replaceChildren();
    inspector.hidden = !node || (!isBlock(node) && !isSection(node));
    if (inspector.hidden) {
      return;
    }
    if (isSection(node)) {
      inspector.append(
        element('h3', {}, icon('section'), label(node)),
        field('Style', sectionStyle(node), (value) => {
          setSectionStyle(node, value.split(',').map(toBlockName).filter(Boolean).join(', '), usesTables(studio.editor));
        }, 'e.g. highlight, dark'),
        element('p', { className: 'hint', textContent: 'Saved as Section Metadata.' }),
      );
      const insert = element('button', { type: 'button', className: 'quiet with-text' }, icon('blocks'), 'Insert block here');
      insert.addEventListener('click', () => studio.showTab('blocks'));
      inspector.append(insert);
      return;
    }
    const info = blockInfo(node);
    const rows = rowsOf(node);
    const rowList = element('ol', { className: 'rows' });
    rows.forEach((row, index) => {
      const name = `row ${index + 1}`;
      const li = element('li', {}, element('span', { textContent: excerpt(row, 30) || `Row ${index + 1}` }));
      const actions = element(
        'span',
        { className: 'actions' },
        action('up', `Move ${name} up`, () => {
          if (index === 0) {
            return false;
          }
          rows[index - 1].before(row);
          return node;
        }),
        action('down', `Move ${name} down`, () => {
          if (index === rows.length - 1) {
            return false;
          }
          rows[index + 1].after(row);
          return node;
        }),
        action('delete', `Delete ${name}`, () => {
          if (rows.length < 2) {
            studio.message('A block needs at least one row. Delete the block instead.', true);
            return false;
          }
          row.remove();
          return node;
        }),
      );
      li.append(actions);
      rowList.append(li);
    });
    const columns = columnCount(node);
    const tools = element(
      'div',
      { className: 'tools' },
      action('add', 'Add a row', () => {
        addRow(node);
        return node;
      }, 'Row'),
      action('add', 'Add a column', () => {
        addColumn(node);
        return node;
      }, 'Column'),
      action('remove', 'Remove the last column', () => removeColumn(node) && node, 'Column'),
    );
    inspector.append(
      element('h3', {}, icon('block'), `${toTitle(info.name)}`),
      field('Name', info.name, (value) => {
        const name = toBlockName(value);
        if (!name) {
          studio.message('Block names use letters, numbers and dashes.', true);
          return false;
        }
        setBlockInfo(node, name, blockInfo(node).variants);
        return true;
      }),
      field('Variants', info.variants.join(', '), (value) => {
        setBlockInfo(node, blockInfo(node).name, value.split(',').map(toBlockName).filter(Boolean));
        return true;
      }, 'e.g. dark, wide'),
      element('h4', { textContent: `${rows.length} row${rows.length > 1 ? 's' : ''} · ${columns} column${columns > 1 ? 's' : ''}` }),
      rowList,
      tools,
    );
  };

  const refresh = () => {
    render();
    inspect();
  };

  addSection.addEventListener('click', () => {
    const section = !studio.busy && studio.transaction(() => {
      const created = studio.editor.ownerDocument.createElement('div');
      created.innerHTML = '<p>New section</p>';
      const target = studio.targetSection();
      if (target) {
        target.after(created);
      } else {
        studio.editor.append(created);
      }
      return created;
    });
    if (section) {
      studio.select(section);
    }
  });

  studio.on('page', refresh);
  studio.on('change', () => {
    render();
    if (!inspector.contains(document.activeElement)) {
      inspect();
    }
  });
  studio.on('select', refresh);
}
