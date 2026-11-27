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
import crypto from 'crypto';
import path from 'path';
import {
  lstat, realpath, readFile, writeFile, rename, unlink,
} from 'fs/promises';
import { fileURLToPath } from 'url';
import express from 'express';
import { asyncHandler } from './BaseServer.js';
import { CONTENT_DIR } from '../content/content-shared.js';

const ROUTE = '/.aem/cli/studio';
const ASSETS = fileURLToPath(new URL('../../packages/browser-injectables/src/', import.meta.url));
const revisionOf = (html) => crypto.createHash('sha256').update(html).digest('hex');

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

const SHELL = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AEM Content Studio</title>
<link rel="stylesheet" href="${ROUTE}/studio.css">
<script type="module" src="${ROUTE}/studio.js"></script></head>
<body><header><strong>AEM Content Studio <small>Experimental</small></strong>
<form id="page-form"><label for="page-path">Page</label>
<input id="page-path" value="/" required><button>Open</button></form>
<button id="reload" type="button">Reload latest</button>
<button id="save" type="button" disabled>Save locally</button></header>
<p id="status" role="status" aria-live="polite">Loading local content...</p>
<main><section aria-label="Authoring document"><h1>Authoring document</h1>
<p>Edit text in the document and block tables. Changes stay local until saved.</p>
<iframe id="document" title="Editable authoring document" sandbox="allow-same-origin allow-scripts"></iframe>
</section><section aria-label="Site preview"><h2>Site preview</h2>
<p>The existing AEM server renders the last saved content.</p>
<iframe id="preview" title="Rendered site preview" sandbox="allow-scripts allow-same-origin"></iframe>
</section></main></body></html>`;

export default class ContentStudio {
  constructor(project, server) {
    this.project = project;
    this.server = server;
    this.token = crypto.randomBytes(32).toString('hex');
    this.pending = new Map();
  }

  authorize(req) {
    const hosts = ['localhost', '127.0.0.1', '[::1]'];
    const origins = hosts.map((host) => new URL(`${this.server.scheme}://${host}:${this.server.port}`).origin);
    let origin;
    try {
      origin = new URL(`${req.protocol}://${req.get('host')}`).origin;
    } catch (error) {
      fail(403, 'Studio only accepts same-origin local requests.');
    }
    if (!origins.includes(origin)
      || (req.headers.origin && req.headers.origin !== origin)
      || !['same-origin', 'none', undefined].includes(req.headers['sec-fetch-site'])) {
      fail(403, 'Studio only accepts same-origin local requests.');
    }
  }

  async resolvePage(pagePath) {
    if (typeof pagePath !== 'string' || !pagePath.startsWith('/') || pagePath.includes('//')
      || /[\\?#%:]/.test(pagePath) || [...pagePath].some((char) => char.charCodeAt(0) < 32)) {
      fail(400, 'Use a page path such as / or /products.');
    }
    const segments = pagePath.slice(1).split('/').filter(Boolean);
    if (segments.some((segment) => segment.startsWith('.') || segment.includes('.'))) {
      fail(400, 'Use extension-less page paths without dot segments.');
    }
    if (!segments.length || pagePath.endsWith('/')) {
      segments.push('index');
    }
    segments[segments.length - 1] += '.html';
    let file = await realpath(this.project.directory);
    // Reject symlinks at every level, including content/, for both reads and writes.
    for (const segment of [CONTENT_DIR, ...segments]) {
      file = path.join(file, segment);
      // eslint-disable-next-line no-await-in-loop
      const stat = await lstat(file);
      if (stat.isSymbolicLink()) {
        fail(403, 'Studio cannot edit symbolic links.');
      }
    }
    if (!(await lstat(file)).isFile()) {
      fail(404, 'Local content page not found.');
    }
    return file;
  }

  async read(pagePath) {
    const file = await this.resolvePage(pagePath);
    const html = await readFile(file, 'utf8');
    return { html, revision: revisionOf(html) };
  }

  async save(pagePath, body) {
    if (typeof body?.html !== 'string' || !body.html.trim()
      || typeof body.revision !== 'string') {
      fail(400, 'HTML and the original revision are required.');
    }
    const file = await this.resolvePage(pagePath);
    const previous = this.pending.get(file) || Promise.resolve();
    const saving = previous.catch(() => {}).then(async () => {
      const original = await readFile(await this.resolvePage(pagePath), 'utf8');
      if (revisionOf(original) !== body.revision) {
        fail(409, 'The file changed outside Studio. Reload latest before editing again.');
      }
      const temporary = `${file}.${crypto.randomUUID()}.tmp`;
      try {
        const { mode } = await lstat(file);
        await writeFile(temporary, body.html, { flag: 'wx', mode });
        await this.resolvePage(pagePath);
        if (revisionOf(await readFile(file, 'utf8')) !== body.revision) {
          fail(409, 'The file changed outside Studio. Reload latest before editing again.');
        }
        await rename(temporary, file);
      } finally {
        await unlink(temporary).catch(() => {});
      }
      return { revision: revisionOf(body.html) };
    });
    this.pending.set(file, saving);
    try {
      return await saving;
    } finally {
      if (this.pending.get(file) === saving) {
        this.pending.delete(file);
      }
    }
  }

  setup(app) {
    const router = express.Router();
    router.use((req, res, next) => {
      try {
        this.authorize(req);
        res.set({
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer',
          'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' https: data:; connect-src 'self'; frame-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'",
        });
        next();
      } catch (error) {
        next(error);
      }
    });
    router.get('/', (req, res) => res.type('html').send(SHELL));
    for (const name of ['studio.js', 'studio.css']) {
      router.get(`/${name}`, (req, res) => res.sendFile(path.join(ASSETS, name)));
    }
    router.get('/session', (req, res) => res.json({ token: this.token }));
    router.get('/page', asyncHandler(async (req, res) => {
      res.json(await this.read(req.query.path));
    }));
    router.put('/page', (req, res, next) => {
      if (req.get('x-aem-studio-token') !== this.token) {
        res.status(401).json({ message: 'Missing or invalid Studio session token.' });
      } else if (!req.is('application/json')) {
        res.status(415).json({ message: 'Use Content-Type: application/json.' });
      } else {
        next();
      }
    }, express.json({ limit: '2mb' }), asyncHandler(async (req, res) => {
      res.json(await this.save(req.query.path, req.body));
    }));
    router.use((req, res) => res.status(404).json({ message: 'Studio route not found.' }));
    // eslint-disable-next-line no-unused-vars
    router.use((error, req, res, next) => {
      const missing = ['ENOENT', 'ENOTDIR'].includes(error.code);
      const status = missing ? 404 : error.status || 500;
      let { message } = error;
      if (missing) {
        message = 'Local content page not found. Pull it with aem content first.';
      } else if (status === 500) {
        message = 'Unable to read or save local content.';
      }
      res.status(status).json({ message });
    });
    app.use(ROUTE, router);
  }
}
