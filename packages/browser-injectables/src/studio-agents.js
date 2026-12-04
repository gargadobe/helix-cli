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
export function initAgentWorkspace(studio) {
  const $ = (selector) => document.querySelector(selector);
  const list = $('#agent-list');
  if (!list) {
    return;
  }
  const badge = $('#agent-status');
  const refresh = $('#agent-refresh');
  const log = $('#agent-log');
  const permissions = $('#agent-permissions');
  const conversation = $('#agent-conversation');
  const prompt = $('#agent-prompt');
  const send = $('#agent-send');
  const disconnect = $('#agent-disconnect');
  let state = 'disconnected';
  let sequence = 0;
  let completedTurn = 0;
  let loading = false;
  let timer;
  let permissionKey = '';
  let activeAgent;
  let pendingApprovals = 0;
  const names = new Map();
  let epoch = 0;

  const action = (resource, body = {}) => studio.mutate(`${studio.route}/agent/${resource}`, 'POST', body);
  const showError = (error) => studio.message(error.message, true);
  const syncButtons = () => {
    $('#agent-workspace').hidden = state !== 'disconnected';
    send.disabled = state !== 'ready' || pendingApprovals > 0;
    disconnect.disabled = state === 'disconnected';
    for (const button of list.querySelectorAll('button')) {
      button.disabled = state !== 'disconnected';
    }
    const label = pendingApprovals && state !== 'disconnected' ? 'Awaiting your approval' : {
      connecting: 'Connecting…',
      ready: 'Ready for your next message',
      working: 'Agent working…',
      disconnected: 'Disconnected',
    }[state] || state;
    $('#agent-connection').textContent = state === 'disconnected' ? label : `${names.get(activeAgent) || activeAgent || 'Agent'} · ${label}`;
  };
  const render = async (snapshot, expected = epoch) => {
    if (expected !== epoch) {
      return;
    }
    state = snapshot.state;
    activeAgent = snapshot.agent;
    pendingApprovals = snapshot.permissions.length;
    syncButtons();
    conversation.hidden = state === 'disconnected' && !snapshot.events.length && !log.children.length;
    const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
    for (const event of snapshot.events.filter((entry) => entry.sequence > sequence)) {
      sequence = event.sequence;
      let entry = log.lastElementChild;
      if (event.type !== 'assistant' || entry?.dataset.type !== 'assistant') {
        entry = document.createElement('p');
        entry.dataset.type = event.type;
        if (event.type === 'user') {
          entry.setAttribute('aria-label', 'You');
        } else if (event.type === 'assistant') {
          entry.setAttribute('aria-label', 'Agent');
        }
        log.append(entry);
      }
      entry.append(document.createTextNode(event.text));
    }
    if (nearBottom) {
      log.scrollTop = log.scrollHeight;
    }
    const nextPermissionKey = JSON.stringify(snapshot.permissions);
    if (permissionKey !== nextPermissionKey) {
      permissionKey = nextPermissionKey;
      permissions.replaceChildren(...snapshot.permissions.map((permission) => {
        const card = document.createElement('section');
        const heading = document.createElement('h3');
        heading.textContent = 'Tool approval requested';
        const title = document.createElement('p');
        title.className = 'agent-tool-title';
        title.textContent = permission.tool.title || permission.tool.kind || 'Review this tool request';
        const input = permission.tool.rawInput || {};
        const file = document.createElement('code');
        file.textContent = input.fileName || input.path || '';
        file.hidden = !file.textContent;
        const detail = document.createElement('pre');
        const diff = permission.tool.kind === 'edit' && typeof input.diff === 'string' ? input.diff : null;
        detail.textContent = diff || JSON.stringify(permission.tool, null, 2);
        detail.className = diff ? 'agent-diff' : '';
        detail.tabIndex = 0;
        detail.setAttribute('role', 'region');
        detail.setAttribute('aria-label', diff ? 'Proposed file changes' : 'Tool request details');
        if (diff) {
          // WebKit needs explicit horizontal keyboard scrolling for preformatted regions.
          detail.addEventListener('keydown', (event) => {
            const direction = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
            if (direction && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
              event.preventDefault();
              detail.scrollLeft += direction * 40;
            }
          });
        }
        const full = document.createElement('details');
        full.hidden = !diff;
        const summary = document.createElement('summary');
        summary.textContent = 'Full tool request';
        const raw = document.createElement('pre');
        raw.tabIndex = 0;
        raw.setAttribute('role', 'region');
        raw.setAttribute('aria-label', 'Full tool request JSON');
        raw.textContent = JSON.stringify(permission.tool, null, 2);
        full.append(summary, raw);
        const buttons = document.createElement('div');
        buttons.className = 'tools';
        const choose = (optionId) => {
          const current = epoch;
          buttons.querySelectorAll('button').forEach((button) => button.setAttribute('disabled', ''));
          action('permission', { id: permission.id, optionId })
            .then((result) => render(result, current)).catch((error) => {
              if (current !== epoch) {
                return;
              }
              permissionKey = '';
              showError(error);
            });
        };
        for (const option of permission.options) {
          const button = document.createElement('button');
          button.type = 'button';
          button.textContent = option.kind === 'allow_once' ? 'Allow once' : 'Deny once';
          button.addEventListener('click', () => choose(option.optionId));
          buttons.append(button);
        }
        const deny = document.createElement('button');
        deny.type = 'button';
        deny.textContent = 'Cancel request';
        deny.addEventListener('click', () => choose(null));
        buttons.append(deny);
        card.append(heading, title, file, detail, buttons, full);
        return card;
      }));
    }
    if (snapshot.turn > completedTurn) {
      completedTurn = snapshot.turn;
      studio.emit('project-changed');
      studio.refreshPreview();
      if (studio.dirty) {
        studio.message('Agent finished. Your unsaved edits are preserved; review the disk changes before reloading.', true);
      } else if (studio.pagePath && !studio.busy) {
        await studio.open(studio.pagePath);
      }
    }
  };
  const poll = async () => {
    clearTimeout(timer);
    const current = epoch;
    try {
      await render(await action('state', { after: sequence }), current);
    } catch (error) {
      if (current !== epoch) {
        return;
      }
      showError(error);
      state = 'disconnected';
      syncButtons();
    }
    if (current === epoch && state !== 'disconnected') {
      timer = setTimeout(poll, 700);
    }
  };
  const connect = async (agent) => {
    epoch += 1;
    const current = epoch;
    clearTimeout(timer);
    state = 'connecting';
    activeAgent = agent;
    pendingApprovals = 0;
    sequence = 0;
    completedTurn = 0;
    log.replaceChildren();
    permissions.replaceChildren();
    permissionKey = '';
    conversation.hidden = false;
    syncButtons();
    try {
      await render(await action('connect', { agent }), current);
      if (current === epoch) {
        poll();
        prompt.focus();
      }
    } catch (error) {
      if (current !== epoch) {
        return;
      }
      state = 'disconnected';
      syncButtons();
      showError(error);
    }
  };
  const load = async () => {
    if (loading) {
      return;
    }
    loading = true;
    badge.textContent = 'Checking local agents…';
    refresh.disabled = true;
    list.setAttribute('aria-busy', 'true');
    try {
      const { agents } = await studio.request(`${studio.route}/agents`);
      agents.forEach((agent) => names.set(agent.id, agent.name));
      const installed = agents.filter((agent) => agent.installed);
      list.replaceChildren(...installed.map((agent) => {
        const item = document.createElement('li');
        const title = document.createElement('strong');
        title.textContent = agent.name;
        const command = document.createElement('code');
        command.textContent = agent.command;
        const hint = document.createElement('span');
        hint.textContent = agent.connectable ? 'Native local-agent connection' : 'Detected; no native ACP adapter yet';
        item.append(title, command, hint);
        if (agent.connectable) {
          const button = document.createElement('button');
          button.type = 'button';
          button.textContent = 'Connect';
          button.setAttribute('aria-label', `Connect ${agent.name}`);
          button.addEventListener('click', () => connect(agent.id));
          item.append(button);
        }
        return item;
      }));
      badge.textContent = `${installed.length} local agent${installed.length === 1 ? '' : 's'} found`;
      if (!installed.length) {
        const empty = document.createElement('li');
        empty.textContent = 'No supported CLI found. Looking for copilot, claude, codex, gemini, or opencode on PATH. Restart the dev server if your PATH changed.';
        list.append(empty);
      }
      syncButtons();
    } catch (error) {
      badge.textContent = 'Discovery unavailable';
      const failure = document.createElement('li');
      failure.textContent = `${error.message || 'Unable to discover local agents.'} Use Refresh agents to try again.`;
      list.replaceChildren(failure);
    } finally {
      loading = false;
      refresh.disabled = false;
      list.setAttribute('aria-busy', 'false');
    }
  };
  refresh.addEventListener('click', load);
  disconnect.addEventListener('click', async () => {
    epoch += 1;
    const current = epoch;
    clearTimeout(timer);
    disconnect.disabled = true;
    send.disabled = true;
    try {
      await render(await action('disconnect'), current);
      studio.emit('project-changed');
      studio.refreshPreview();
    } catch (error) {
      showError(error);
      syncButtons();
      poll();
    }
  });
  $('#agent-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (state !== 'ready' || pendingApprovals || !prompt.value.trim()) {
      return;
    }
    const text = prompt.value;
    const current = epoch;
    state = 'working';
    syncButtons();
    try {
      await render(await action('message', { text, page: studio.pagePath }), current);
      if (current === epoch) {
        prompt.value = '';
        poll();
      }
    } catch (error) {
      if (current !== epoch) {
        return;
      }
      state = 'ready';
      syncButtons();
      showError(error);
    }
  });
  studio.on('agent-open', () => {
    load();
    poll();
  });
  window.addEventListener('pagehide', () => clearTimeout(timer));
}
