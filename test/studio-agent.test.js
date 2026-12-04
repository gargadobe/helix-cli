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
import assert from 'assert';
import { EventEmitter } from 'events';
import { PassThrough } from 'stream';
import sinon from 'sinon';
import StudioAgentBridge from '../src/server/StudioAgentBridge.js';

const tick = () => new Promise((resolve) => {
  setImmediate(resolve);
});

describe('Studio native agent conversation', () => {
  let bridge;
  let children;
  let spawnAgent;
  let autoInitialize;

  function fakeAgent() {
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.requests = [];
    child.reply = (id, result) => child.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
    child.notify = (update) => child.stdout.write(`${JSON.stringify({
      jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'native-session', update },
    })}\n`);
    child.stdin.on('data', (data) => {
      const request = JSON.parse(String(data));
      child.requests.push(request);
      if (request.method === 'initialize' && autoInitialize) {
        child.reply(request.id, { protocolVersion: 1 });
      } else if (request.method === 'session/new') {
        child.reply(request.id, { sessionId: 'native-session' });
      }
    });
    child.kill = sinon.spy();
    children.push(child);
    return child;
  }

  beforeEach(() => {
    children = [];
    autoInitialize = true;
    spawnAgent = sinon.spy(fakeAgent);
    bridge = new StudioAgentBridge('/test/project', { spawnAgent });
  });

  afterEach(() => bridge.close());

  it('starts only an allowlisted native agent in the project without auto-approval flags', async () => {
    await assert.rejects(bridge.connect('__proto__'), { status: 400 });
    await assert.rejects(bridge.connect('claude'), { status: 400 });
    await bridge.connect('copilot');
    assert.equal(spawnAgent.firstCall.args[0], 'copilot');
    assert.deepEqual(spawnAgent.firstCall.args[1], ['--acp']);
    assert.equal(spawnAgent.firstCall.args[2].cwd, '/test/project');
    assert.equal(bridge.snapshot().state, 'ready');
    await assert.rejects(bridge.connect('gemini'), { status: 409 });
    assert.deepEqual(children[0].requests[1].params, { cwd: '/test/project', mcpServers: [] });
  });

  it('streams user-visible output and keeps follow-ups in the same agent session', async () => {
    await bridge.connect('copilot');
    const child = children[0];
    bridge.send('Change the heading', 'Current page: /launch');
    assert.throws(() => bridge.send('overlap'), { status: 409 });
    child.notify({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Updated ' } });
    child.notify({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'the page.' } });
    child.notify({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'private reasoning' } });
    const first = child.requests.find((request) => request.method === 'session/prompt');
    assert.equal(first.params.sessionId, 'native-session');
    assert.match(first.params.prompt[0].text, /Current page: \/launch/);
    assert.equal(bridge.snapshot().events.filter((event) => event.type === 'assistant').map((event) => event.text).join(''), 'Updated the page.');
    assert.doesNotMatch(JSON.stringify(bridge.snapshot()), /private reasoning/);
    child.reply(first.id, { stopReason: 'end_turn' });
    await tick();
    assert.equal(bridge.snapshot().turn, 1);
    bridge.send('Make it shorter');
    const prompts = child.requests.filter((request) => request.method === 'session/prompt');
    assert.equal(prompts[1].params.sessionId, first.params.sessionId);
    child.reply(prompts[1].id, { stopReason: 'end_turn' });
    await tick();
    assert.equal(bridge.snapshot().turn, 2);
    assert.equal(spawnAgent.callCount, 1);
    assert.throws(() => bridge.send(''), { status: 400 });
    assert.throws(() => bridge.send('a'.repeat(16001)), { status: 400 });
  });

  it('waits for explicit one-time approvals and rejects invented or persistent options', async () => {
    await bridge.connect('copilot');
    const child = children[0];
    child.stdout.write(`${JSON.stringify({
      jsonrpc: '2.0',
      id: 'tool-permission',
      method: 'session/request_permission',
      params: {
        toolCall: { kind: 'edit', title: 'Edit page', rawInput: { path: '/test/project/content/index.html' } },
        options: [
          { optionId: 'once', name: 'Approve', kind: 'allow_once' },
          { optionId: 'always', name: 'Approve all', kind: 'allow_always' },
        ],
      },
    })}\n`);
    const permission = bridge.snapshot().permissions[0];
    assert.equal(permission.options.length, 1);
    assert.match(JSON.stringify(permission.tool), /content\/index.html/);
    assert.throws(() => bridge.approve(permission.id, 'always'), { status: 400 });
    assert.equal(child.requests.some((request) => request.id === 'tool-permission'), false);
    bridge.approve(permission.id, 'once');
    assert.deepEqual(child.requests.at(-1).result, { outcome: { outcome: 'selected', optionId: 'once' } });
    assert.equal(bridge.snapshot().permissions.length, 0);
    assert.throws(() => bridge.approve(permission.id, 'once'), { status: 404 });
  });

  it('cancels outstanding work and does not let an old turn close a new connection', async () => {
    await bridge.connect('copilot');
    bridge.send('Work on this page');
    bridge.close();
    await bridge.connect('opencode');
    await tick();
    assert.equal(bridge.snapshot().state, 'ready');
    assert.equal(bridge.snapshot().agent, 'opencode');
    assert.equal(children[0].kill.calledOnce, true);
    assert.equal(children[0].requests.some((request) => request.method === 'session/cancel'), true);
    assert.equal(children[1].kill.called, false);
  });

  it('does not let a cancelled connection attempt close its replacement', async () => {
    autoInitialize = false;
    const first = assert.rejects(bridge.connect('copilot'), { status: 502 });
    bridge.close();
    autoInitialize = true;
    await bridge.connect('opencode');
    await first;
    children[0].emit('error', new Error('Late process failure'));
    assert.equal(bridge.snapshot().state, 'ready');
    assert.equal(children[1].kill.called, false);
  });

  it('reports authentication failures and unsupported client requests without executing tools', async () => {
    await bridge.connect('copilot');
    const child = children[0];
    child.stdout.write('not protocol JSON\n');
    child.stdout.write(`${JSON.stringify({
      jsonrpc: '2.0', id: 88, method: 'terminal/create', params: { command: 'bad' },
    })}\n`);
    assert.equal(child.requests.at(-1).error.code, -32601);
    bridge.send('Check sign-in');
    const prompt = child.requests.find((request) => request.method === 'session/prompt');
    child.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: prompt.id, error: { code: -32000, message: 'Authentication required' } })}\n`);
    await tick();
    assert.equal(bridge.snapshot().state, 'disconnected');
    assert.match(JSON.stringify(bridge.snapshot().events), /Authentication required/);
  });
});
