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

// eslint-disable-next-line import/prefer-default-export
export function initChanges(studio) {
  const panel = document.querySelector('#panel-changes');
  if (!panel) {
    return;
  }
  const list = panel.querySelector('#changes-list');
  const refreshButton = panel.querySelector('#changes-refresh');
  const diff = panel.querySelector('#changes-diff');
  const message = panel.querySelector('#changes-message');
  let busy = false;
  let generation = 0;
  let diffGeneration = 0;

  const hint = (text) => {
    const element = document.createElement('p');
    element.className = 'hint';
    element.textContent = text;
    return element;
  };
  const selectedPaths = () => [...panel.querySelectorAll('[data-da-file]:checked')]
    .map((input) => input.dataset.daFile);
  const updateDraft = () => {
    panel.querySelector('#changes-draft').hidden = !studio.dirty;
    const publish = panel.querySelector('[data-publish="content"]');
    if (publish) {
      publish.disabled = busy || studio.dirty || publish.dataset.available !== 'true';
    }
    const review = panel.querySelector('[data-da-action="review"]');
    if (review) {
      review.disabled = busy || studio.dirty || !selectedPaths().length;
    }
  };
  const selectionOf = (group, section, publish) => () => {
    const selected = selectedPaths();
    const same = JSON.stringify(selected.slice().sort())
      === JSON.stringify(group.reviewed.slice().sort());
    publish.setAttribute('data-available', String(group.canPublish && same));
    publish.toggleAttribute('disabled', busy || studio.dirty || !group.canPublish || !same);
    const review = section.querySelector('[data-da-action="review"]');
    if (review) {
      review.disabled = busy || studio.dirty || !selected.length;
    }
  };
  const connectGroup = (input, control) => async () => {
    if (busy) {
      return;
    }
    const [org, site, extra] = input.value.trim().split('/');
    if (!org || !site || extra) {
      input.setCustomValidity('Enter organization/site.');
      input.reportValidity();
      return;
    }
    input.setCustomValidity('');
    if (!await studio.confirm({
      title: 'Connect DA publishing?',
      description: `Use server-side DA APIs for ${org}/${site}. This does not clone content or upload any files. API credentials must already be configured on the server.`,
      confirmLabel: 'Connect DA',
    }) || busy) {
      return;
    }
    busy = true;
    control.setAttribute('disabled', '');
    try {
      const result = await studio.mutate(`${studio.route}/changes/content/connect`, 'POST', { org, site });
      studio.message(result.message);
    } catch (error) {
      studio.message(error.message, true);
    } finally {
      busy = false;
      // eslint-disable-next-line no-use-before-define
      refresh();
    }
  };
  const reviewGroup = (group) => async () => {
    if (busy || studio.dirty) {
      return;
    }
    const paths = selectedPaths();
    if (!paths.length) {
      return;
    }
    busy = true;
    try {
      const result = await studio.mutate(`${studio.route}/changes/content/review`, 'POST', {
        paths, revision: group.revision,
      });
      studio.message(result.message);
    } catch (error) {
      studio.message(error.message, true);
    } finally {
      busy = false;
      // eslint-disable-next-line no-use-before-define
      refresh();
    }
  };
  const showDiff = async (target, file) => {
    diffGeneration += 1;
    const current = diffGeneration;
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'quiet';
    close.textContent = 'Close comparison';
    close.addEventListener('click', () => {
      diff.close();
    });
    diff.replaceChildren(close, hint('Loading saved-file comparison…'));
    diff.hidden = false;
    if (!diff.open) {
      diff.showModal();
    }
    try {
      const result = await studio.request(`${studio.route}/changes/diff?target=${target}&path=${encodeURIComponent(file)}`);
      if (current !== diffGeneration) {
        return;
      }
      const title = document.createElement('h3');
      title.textContent = result.path;
      diff.replaceChildren(title, close);
      if (result.binary) {
        diff.append(hint('Binary file or large comparison. Review this file in your editor.'));
      } else {
        for (const [label, text] of [[result.baseline, result.before], ['Saved local file', result.after]]) {
          const heading = document.createElement('h4');
          heading.textContent = label;
          const pre = document.createElement('pre');
          pre.tabIndex = 0;
          pre.setAttribute('role', 'region');
          pre.setAttribute('aria-label', label);
          pre.textContent = text || '(File not present)';
          diff.append(heading, pre);
        }
      }
    } catch (error) {
      if (current === diffGeneration) {
        diff.replaceChildren(close, hint(error.message));
      }
    }
  };

  const publishGroup = (target, group, publish) => async () => {
    if (busy || (target === 'content' && studio.dirty)) {
      return;
    }
    if (target === 'code' && group.files.length && !message.value.trim()) {
      message.reportValidity();
      message.focus();
      return;
    }
    const accepted = await studio.confirm({
      title: target === 'code' ? 'Push code to Git?' : 'Push content to DA?',
      description: `${group.mode === 'http' ? group.reviewed.length : group.files.length} saved file changes${group.ahead ? ` and ${group.ahead} existing commits` : ''} will be sent to ${group.destination}${group.branch ? ` (${group.branch})` : ''}. Listed, selected deletions are included. ${target === 'code' ? 'Repository automation may run after pushing.' : 'This updates DA source content, not the live site.'}`,
      confirmLabel: target === 'code' ? 'Push code' : 'Push to DA',
    });
    if (!accepted || busy || (target === 'content' && studio.dirty)) {
      return;
    }
    busy = true;
    panel.querySelectorAll('[data-publish]').forEach((control) => {
      control.setAttribute('disabled', '');
    });
    const label = target === 'content' ? 'Connecting to DA…' : 'Pushing code…';
    publish.replaceChildren(document.createTextNode(label));
    try {
      const result = await studio.mutate(`${studio.route}/changes/publish/${target}`, 'POST', {
        revision: group.revision,
        message: message.value.trim(),
        ...(group.mode === 'http' ? { paths: selectedPaths() } : {}),
      });
      studio.message(result.message);
      if (diff.open) {
        diff.close();
      }
    } catch (error) {
      studio.message(error.message, true);
    } finally {
      busy = false;
      // eslint-disable-next-line no-use-before-define
      refresh();
    }
  };
  const refresh = async () => {
    generation += 1;
    const current = generation;
    refreshButton.disabled = true;
    list.setAttribute('aria-busy', 'true');
    try {
      const state = await studio.request(`${studio.route}/changes`);
      if (current !== generation) {
        return;
      }
      list.replaceChildren();
      for (const target of ['code', 'content']) {
        const group = state[target];
        const section = document.createElement('section');
        section.className = 'change-group';
        const heading = document.createElement('h3');
        heading.textContent = target === 'code' ? 'Code → Git' : 'Content → DA';
        section.append(heading);
        if (group.destination) {
          section.append(hint(`${group.destination}${group.branch ? ` · ${group.branch}` : ''}`));
        }
        if (group.reason) {
          section.append(hint(group.reason));
        }
        if (group.canConnect) {
          const label = document.createElement('label');
          label.className = 'changes-message';
          label.textContent = 'DA destination';
          const input = document.createElement('input');
          input.placeholder = 'organization/site';
          input.setAttribute('aria-label', 'DA organization/site');
          input.addEventListener('input', () => input.setCustomValidity(''));
          label.append(input);
          const connect = document.createElement('button');
          connect.type = 'button';
          connect.textContent = 'Connect DA publishing';
          connect.dataset.daAction = 'connect';
          connect.disabled = busy;
          connect.addEventListener('click', connectGroup(input, connect));
          section.append(label, connect);
        }
        if (group.ahead) {
          section.append(hint(`${group.ahead} local commit${group.ahead === 1 ? '' : 's'} ahead of the tracked branch.`));
        }
        const files = document.createElement('ul');
        files.className = 'change-files';
        for (const file of group.files) {
          const item = document.createElement('li');
          if (group.mode === 'http' && !group.canConnect) {
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.dataset.daFile = file.path;
            checkbox.setAttribute('aria-label', `Select ${file.path} for DA review`);
            checkbox.checked = group.reviewed.includes(file.path);
            checkbox.disabled = busy;
            item.append(checkbox);
          }
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'quiet';
          const badge = document.createElement('span');
          badge.className = 'badge';
          badge.textContent = file.status === 'local' ? 'Local' : file.status.slice(0, 1).toUpperCase();
          badge.setAttribute('aria-label', file.status);
          const name = document.createElement('span');
          name.textContent = file.path;
          button.append(badge, name);
          button.addEventListener('click', () => showDiff(target, file.path));
          item.append(button);
          files.append(item);
        }
        section.append(files);
        if (!group.files.length) {
          section.append(hint('No saved file changes.'));
        }
        const publish = document.createElement('button');
        publish.type = 'button';
        publish.className = 'primary';
        publish.dataset.publish = target;
        publish.dataset.available = String(group.canPublish);
        publish.textContent = group.files.length ? 'Commit & push code' : 'Push code commits';
        if (target === 'content') {
          publish.textContent = 'Push content to DA';
        }
        publish.disabled = busy || !group.canPublish;
        publish.addEventListener('click', publishGroup(target, group, publish));
        if (group.canReview) {
          const review = document.createElement('button');
          review.type = 'button';
          review.textContent = 'Review selected DA files';
          review.dataset.daAction = 'review';
          review.disabled = busy || studio.dirty || !selectedPaths().length;
          review.addEventListener('click', reviewGroup(group));
          section.append(review);
        }
        section.append(publish);
        list.append(section);
        if (group.mode === 'http') {
          const updateSelection = selectionOf(group, section, publish);
          section.addEventListener('change', updateSelection);
          updateSelection();
        }
      }
      updateDraft();
    } catch (error) {
      if (current === generation) {
        studio.message(error.message, true);
      }
    } finally {
      if (current === generation) {
        refreshButton.disabled = false;
        list.setAttribute('aria-busy', 'false');
      }
    }
  };
  const refreshIfVisible = () => {
    updateDraft();
    if (!panel.hidden && !busy) {
      refresh();
    }
  };
  diff.addEventListener('close', () => {
    diffGeneration += 1;
    diff.hidden = true;
  });
  refreshButton.addEventListener('click', refresh);
  studio.on('tab', (name) => {
    if (name === 'changes') {
      refreshIfVisible();
    }
  });
  studio.on('change', updateDraft);
  studio.on('saved', refreshIfVisible);
  studio.on('page', refreshIfVisible);
  studio.on('project-changed', refreshIfVisible);
}
