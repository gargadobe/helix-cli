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
import crypto from 'crypto';
import fs from 'fs/promises';
import http from 'http';
import path from 'path';
import { EventEmitter } from 'events';
import sinon from 'sinon';
import StudioSites from '../src/server/StudioSites.js';
import { createTestRoot } from './utils.js';

describe('Studio local site registry', () => {
  let root;
  let manager;
  let listener;
  let sessionId;
  let launch;
  let child;
  let url;

  async function project(name) {
    const directory = path.join(root, name);
    await fs.mkdir(path.join(directory, 'scripts'), { recursive: true });
    await fs.mkdir(path.join(directory, '.git'));
    await fs.mkdir(path.join(directory, 'content'));
    await fs.writeFile(path.join(directory, 'scripts/aem.js'), '');
    await fs.writeFile(path.join(directory, 'content/index.html'), 'Keep authored content');
    return directory;
  }

  beforeEach(async () => {
    root = await createTestRoot();
    const directory = await project('first');
    listener = http.createServer((req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ project: { id: sessionId }, token: 'never-persist-this' }));
    });
    await new Promise((resolve) => {
      listener.listen(0, '127.0.0.1', resolve);
    });
    const server = { scheme: 'http', hostname: '127.0.0.1', port: listener.address().port };
    url = `http://127.0.0.1:${server.port}/.aem/cli/studio`;
    child = new EventEmitter();
    child.kill = sinon.spy();
    launch = sinon.stub().callsFake(async (options, created) => {
      if (options.create) {
        await project(path.basename(options.directory));
        await created();
      }
      sessionId = crypto.createHash('sha256').update(options.directory).digest('hex');
      return { url, child };
    });
    manager = new StudioSites({ directory, proxyUrl: new URL('https://main--demo--org.aem.page/?ignored=1') }, server, {
      directory: path.join(root, '.aem', 'aem-studio'), launch,
    });
    sessionId = manager.id;
  });

  afterEach(async () => {
    manager.close();
    await new Promise((resolve) => {
      listener.close(resolve);
    });
    await fs.rm(root, { recursive: true, force: true });
  });

  it('remembers current projects privately without credentials and survives a new manager', async () => {
    const first = await manager.list();
    assert.equal(first.sites.length, 1);
    assert.equal(first.sites[0].running, true);
    assert.equal(first.sites[0].current, true);
    assert.equal(first.sites[0].source, 'https://main--demo--org.aem.page/');
    const file = path.join(manager.directory, 'sites', `${manager.id}.json`);
    const stored = await fs.readFile(file, 'utf8');
    assert.ok(!stored.includes('never-persist-this'));
    assert.ok(!stored.includes('ignored'));
    assert.equal((await fs.stat(file)).mode.toString(8).slice(-3), '600');
    assert.equal((await fs.stat(manager.directory)).mode.toString(8).slice(-3), '700');
    const again = new StudioSites(manager.project, manager.server, {
      directory: manager.directory, launch,
    });
    assert.equal((await again.list()).sites[0].id, manager.id);
    assert.deepEqual(await again.open({ id: manager.id }), { url, id: manager.id });
    assert.equal(launch.callCount, 0);
  });

  it('opens an existing project without replacing content and verifies its live identity', async () => {
    const directory = await project('second');
    const result = await manager.open({ mode: 'existing', directory, source: 'https://example.com/some/page' });
    assert.equal(result.url, url);
    assert.deepEqual(launch.firstCall.args[0], { directory, source: 'https://example.com/', create: false });
    assert.equal(await fs.readFile(path.join(directory, 'content/index.html'), 'utf8'), 'Keep authored content');
    const persisted = await manager.readRecord(path.join(manager.directory, 'sites', `${result.id}.json`));
    assert.equal(persisted.source, 'https://example.com/');
    assert.deepEqual(await manager.open({ id: result.id }), result);
    assert.equal(launch.callCount, 1);
    manager.close();
    sinon.assert.calledWithExactly(child.kill, 'SIGTERM');
  });

  it('lists projects from the launcher without registering the launch directory', async () => {
    const launcher = new StudioSites({ directory: root }, manager.server, {
      directory: manager.directory, launch, launcher: true,
    });
    try {
      assert.deepEqual((await launcher.list()).sites, []);
      await manager.registerCurrent();
      const { sites } = await launcher.list();
      assert.deepEqual(sites.map(({ id, current }) => ({ id, current })), [
        { id: manager.id, current: false },
      ]);
      assert.deepEqual(await launcher.open({ id: manager.id }), { url, id: manager.id });
    } finally {
      launcher.close();
    }
  });

  it('never overwrites existing folders and rejects invalid paths or credential-bearing URLs', async () => {
    await assert.rejects(manager.open({ mode: 'create', directory: manager.project.directory }), { status: 409 });
    await assert.rejects(manager.open({ mode: 'existing', directory: 'relative/path' }), { status: 400 });
    await assert.rejects(manager.open({ mode: 'existing', directory: manager.project.directory, source: 'https://user:secret@example.com/' }), { status: 400 });
    await assert.rejects(manager.open({ mode: 'existing', directory: root }), { status: 400 });
    assert.equal(launch.callCount, 0);
    assert.equal(await fs.readFile(path.join(manager.project.directory, 'content/index.html'), 'utf8'), 'Keep authored content');
  });

  it('creates new project records and serializes repeated start requests', async () => {
    const directory = path.join(root, 'new-site');
    let release;
    launch.callsFake(() => new Promise((resolve) => {
      release = resolve;
    }));
    const pending = manager.open({ mode: 'create', directory, source: '' });
    await assert.rejects(manager.open({ mode: 'create', directory }), { status: 409 });
    while (!release) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => {
        setTimeout(resolve, 5);
      });
    }
    await project('new-site');
    sessionId = crypto.createHash('sha256').update(directory).digest('hex');
    release({ url, child });
    assert.equal((await pending).id, sessionId);
    assert.equal(launch.callCount, 1);
  });

  it('keeps created files and their registry entry when startup fails so they can be reopened', async () => {
    const directory = path.join(root, 'recoverable');
    launch.callsFake(async (options, created) => {
      await project('recoverable');
      await created();
      throw Error('Import unavailable');
    });
    await assert.rejects(manager.open({ mode: 'create', directory }), /Import unavailable/);
    assert.equal(await fs.readFile(path.join(directory, 'content/index.html'), 'utf8'), 'Keep authored content');
    const entries = (await manager.list()).sites;
    assert.equal(entries.find((entry) => entry.directory === directory).running, false);
  });

  it('does not trust reused ports or remote endpoints in registry records', async () => {
    const record = await manager.registerCurrent();
    sessionId = 'another-project';
    assert.equal(await manager.online(record), false);
    const file = path.join(manager.directory, 'sites', `${manager.id}.json`);
    await fs.writeFile(file, JSON.stringify({ ...record, url: 'https://example.com/.aem/cli/studio' }));
    assert.equal((await manager.readRecord(file)).url, null);
  });

  it('stops only its owned worker if Studio shuts down during startup', async () => {
    const directory = await project('starting');
    let release;
    launch.callsFake(async (options, created, started) => {
      started(child);
      await new Promise((resolve) => {
        release = resolve;
      });
      return { url, child };
    });
    const opening = manager.open({ mode: 'existing', directory });
    while (!release) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => {
        setTimeout(resolve, 5);
      });
    }
    manager.close();
    sinon.assert.calledWithExactly(child.kill, 'SIGTERM');
    release();
    await assert.rejects(opening, { status: 503 });
  });

  it('refuses symlink registry files and directories without touching the destination', async () => {
    await manager.initialize();
    const destination = path.join(root, 'keep.json');
    await fs.writeFile(destination, 'Keep me');
    await fs.symlink(destination, path.join(manager.directory, 'sites', `${manager.id}.json`));
    await assert.rejects(manager.registerCurrent(), { status: 403 });
    assert.equal(await fs.readFile(destination, 'utf8'), 'Keep me');
    const linked = path.join(root, 'linked-registry');
    await fs.symlink(manager.directory, linked);
    const other = new StudioSites(manager.project, manager.server, { directory: linked });
    await assert.rejects(other.initialize(), { status: 403 });
  });
});
