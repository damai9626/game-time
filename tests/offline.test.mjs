import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

test('35 · Offline startup and assets work at a GitHub project path, including hash navigation', async () => {
  const scope = 'https://family.github.io/game-time/';
  const handlers = {};
  const stores = new Map();
  let online = true;
  let requests = 0;

  async function network(request) {
    requests++;
    assert.ok(online, 'The offline shell should never need the network.');
    const url = typeof request === 'string' ? request : request.url;
    const resource = new URL(url).pathname.slice('/game-time/'.length);
    return readFile(new URL('../' + resource, import.meta.url), 'utf8');
  }

  const caches = {
    async open(key) {
      if (!stores.has(key)) stores.set(key, new Map());
      const cache = stores.get(key);
      return {
        async addAll(items) {
          for (const item of items) cache.set(item.url, await network(item));
        },
        async match(url) { return cache.get(url); },
      };
    },
    async keys() { return [...stores.keys()]; },
    async delete(key) { stores.delete(key); },
  };
  const self = {
    registration: {scope},
    clients: {async claim() {}},
    addEventListener(name, handler) { handlers[name] = handler; },
  };
  const script = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  vm.runInNewContext(script, {caches, self, URL, Request, fetch: network});
  async function dispatch(name) {
    let pending;
    handlers[name]({waitUntil(promise) { pending = promise; }});
    await pending;
  }
  async function request(url, mode = 'cors') {
    let response;
    handlers.fetch({request: {url, method: 'GET', mode}, respondWith(value) { response = value; }});
    return response;
  }

  const old = 'game-time:' + scope + ':0.9.0';
  const neighbor = 'other-app:https://family.github.io/words/:1';
  await caches.open(old);
  await caches.open(neighbor);
  await dispatch('install');
  await dispatch('activate');
  const installRequests = requests;
  assert.equal(stores.has(old), false);
  assert.equal(stores.has(neighbor), true);

  online = false;
  for (const path of ['', '#report', '?from=home#settings', 'index.html#history']) {
    assert.match(await request(scope + path, 'navigate'), /<title>Game Time<\/title>/);
  }
  for (const resource of ['src/app.js', 'src/admin.js', 'src/report.js', 'styles.css', 'manifest.webmanifest']) {
    assert.ok(await request(scope + resource));
  }
  assert.equal(await request('https://family.github.io/words/', 'navigate'), undefined);
  assert.equal(requests, installRequests);
});
