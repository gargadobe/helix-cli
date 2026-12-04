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
import { spawn } from 'child_process';
import crypto from 'crypto';
import { ACP_COMMANDS } from './StudioAgents.js';

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

/**
 * One project-scoped ACP conversation. Only fixed, native CLI launch commands are accepted.
 * Agents retain their own tool permissions; requests are never auto-approved by Studio.
 */
export default class StudioAgentBridge {
  constructor(directory, { spawnAgent = spawn } = {}) {
    this.directory = directory;
    this.spawnAgent = spawnAgent;
    this.child = null;
    this.pending = new Map();
    this.permissions = new Map();
    this.sequence = 0;
    this.requestId = 0;
    this.events = [];
    this.state = 'disconnected';
    this.turn = 0;
    this.idleTimer = null;
  }

  event(type, text) {
    this.sequence += 1;
    this.events.push({ sequence: this.sequence, type, text: String(text).slice(0, 32000) });
    if (this.events.length > 1000) {
      this.events.shift();
    }
  }

  snapshot(after = 0) {
    return {
      state: this.state,
      agent: this.agent || null,
      turn: this.turn,
      sequence: this.sequence,
      events: this.events.filter((event) => event.sequence > after),
      permissions: [...this.permissions.values()]
        .map(({ id, tool, options }) => ({ id, tool, options })),
    };
  }

  write(message) {
    if (this.child?.stdin.writable) {
      this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
    }
  }

  rpc(method, params, timeout = 60000) {
    this.requestId += 1;
    const id = this.requestId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('The local agent timed out. Disconnect and try again.'));
      }, timeout);
      timer.unref();
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      this.write({ id, method, params });
    });
  }

  receive(message) {
    if (!message.method && this.pending.has(message.id)) {
      const pending = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) {
        pending.reject(new Error(message.error.message || 'The agent rejected this request.'));
      } else {
        pending.resolve(message.result);
      }
      return;
    }
    if (message.method === 'session/update') {
      const update = message.params?.update;
      if (update?.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text') {
        this.event('assistant', update.content.text);
      } else if (['tool_call', 'tool_call_update'].includes(update?.sessionUpdate)) {
        this.event('tool', `${update.title || 'Tool'}${update.status ? ` · ${update.status}` : ''}`);
      }
    } else if (message.method === 'session/request_permission' && message.id !== undefined) {
      const params = message.params || {};
      const id = crypto.randomUUID();
      this.permissions.set(id, {
        id,
        requestId: message.id,
        tool: params.toolCall || {},
        // Never offer persistent changes to a customer's CLI permission configuration.
        options: (params.options || []).filter((option) => ['allow_once', 'reject_once'].includes(option.kind)),
      });
    } else if (message.id !== undefined && message.method) {
      this.write({ id: message.id, error: { code: -32601, message: 'Client capability not supported.' } });
    }
  }

  async connect(agent) {
    if (this.child) {
      fail(409, 'Disconnect the current agent before starting another conversation.');
    }
    if (!Object.hasOwn(ACP_COMMANDS, agent)) {
      fail(400, 'This agent has no native ACP adapter. Choose Copilot, Gemini CLI, or OpenCode.');
    }
    const [command, ...args] = ACP_COMMANDS[agent];
    this.agent = agent;
    this.events = [];
    this.permissions.clear();
    this.turn = 0;
    this.state = 'connecting';
    const child = this.spawnAgent(command, args, {
      cwd: this.directory,
      shell: process.platform === 'win32',
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child = child;
    let buffer = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (data) => {
      if (this.child !== child) {
        return;
      }
      buffer += data;
      if (buffer.length > 4 * 1024 * 1024) {
        this.event('error', 'Agent protocol output exceeded the limit.');
        this.close();
        return;
      }
      let end = buffer.indexOf('\n');
      while (end !== -1) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        try {
          this.receive(JSON.parse(line));
        } catch {
          // Non-protocol diagnostics belong on stderr, not in the conversation.
        }
        end = buffer.indexOf('\n');
      }
    });
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (data) => {
      stderr = `${stderr}${data}`.slice(-4000);
    });
    child.stdin.on('error', () => {});
    child.on('error', (error) => {
      if (this.child === child) {
        this.event('error', `Unable to start ${command}: ${error.message}`);
        this.close();
      }
    });
    child.on('exit', (code) => {
      if (this.child === child) {
        this.event('error', `Local agent exited (${code ?? 'signal'}). ${stderr}`);
        this.close();
      }
    });
    try {
      const initialized = await this.rpc('initialize', {
        protocolVersion: 1,
        clientInfo: { name: 'aem-studio', title: 'AEM Studio', version: '1.0.0' },
        clientCapabilities: { _meta: { 'github.com/copilot': { interactive: true } } },
      });
      if (initialized.protocolVersion !== 1) {
        throw new Error('This agent uses an unsupported ACP protocol version.');
      }
      const session = await this.rpc('session/new', { cwd: this.directory, mcpServers: [] });
      this.sessionId = session.sessionId;
      if (!this.sessionId) {
        throw new Error('The agent did not create a conversation.');
      }
      this.state = 'ready';
      this.event('status', 'Connected. Messages use your local CLI account and project permissions.');
      this.touch();
    } catch (error) {
      if (this.child === child) {
        this.close();
      }
      fail(502, `${error.message} Check the CLI's sign-in in your terminal, then reconnect.`);
    }
    return this.snapshot();
  }

  touch() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.event('status', 'Disconnected after 30 minutes without a message.');
      this.close();
    }, 30 * 60 * 1000);
    this.idleTimer.unref();
  }

  send(text, context = '') {
    if (this.state !== 'ready') {
      fail(409, 'Connect an idle agent before sending a message.');
    }
    if (typeof text !== 'string' || !text.trim() || text.length > 16000) {
      fail(400, 'Write a message of up to 16,000 characters.');
    }
    clearTimeout(this.idleTimer);
    this.state = 'working';
    const { child } = this;
    this.event('user', text);
    this.rpc('session/prompt', {
      sessionId: this.sessionId,
      prompt: [{ type: 'text', text: `${context}\n\n${text}`.trim() }],
    }, 10 * 60 * 1000).then((result) => {
      if (this.child !== child) {
        return;
      }
      this.state = 'ready';
      this.turn += 1;
      this.event('status', result.stopReason === 'cancelled' ? 'Turn stopped. Review any partial file changes.' : 'Turn complete. Review the project diff.');
      this.touch();
    }).catch((error) => {
      if (this.child === child) {
        this.event('error', error.message);
        this.close();
      }
    });
    return this.snapshot();
  }

  approve(id, optionId) {
    const permission = this.permissions.get(id);
    if (!permission) {
      fail(404, 'This permission request is no longer pending.');
    }
    if (optionId !== null && !permission.options.some((option) => option.optionId === optionId)) {
      fail(400, 'Choose an offered one-time permission.');
    }
    this.write({
      id: permission.requestId,
      result: { outcome: optionId === null ? { outcome: 'cancelled' } : { outcome: 'selected', optionId } },
    });
    this.permissions.delete(id);
    return this.snapshot();
  }

  close() {
    clearTimeout(this.idleTimer);
    if (this.state === 'working') {
      this.write({ method: 'session/cancel', params: { sessionId: this.sessionId } });
    }
    for (const permission of this.permissions.values()) {
      this.write({ id: permission.requestId, result: { outcome: { outcome: 'cancelled' } } });
    }
    this.permissions.clear();
    const { child } = this;
    this.child = null;
    this.state = 'disconnected';
    for (const pending of this.pending.values()) {
      pending.reject(new Error('The local agent disconnected.'));
    }
    this.pending.clear();
    child?.stdin.end();
    child?.kill();
  }
}
