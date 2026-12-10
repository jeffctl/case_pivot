const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');
const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'pivot_capture.js'), 'utf8');
const KEY = '__socCasePivotCaptureV1__';
const caseRow = id => ({ id: String(id), created: '2026-12-09T19:00:00Z', name: 'Synthetic detection', CustomFields: { entity: 'synthetic-host' } });
const envelope = (id, total = 1) => ({ total, data: [caseRow(id)] });
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve)); };
function deferred() { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
class Element {
  constructor(tag) { this.tag = tag; this.style = {}; this.children = []; this.listeners = {}; this.textContent = ''; this.value = ''; this.hidden = false; }
  append(...children) { for (const child of children) { child.parent = this; this.children.push(child); } }
  attachShadow() { this.shadowRoot = new Element('shadow'); return this.shadowRoot; }
  setAttribute() {}
  addEventListener(name, callback) { (this.listeners[name] ||= []).push(callback); }
  async click() { for (const callback of this.listeners.click || []) await callback(); }
  focus() { this.focused = true; }
  select() { this.selected = true; }
  remove() { this.removed = true; if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); }
}
function setup() {
  const body = new Element('body');
  const document = { body, documentElement: body, createElement: tag => new Element(tag), execCommand: () => false };
  const nativeCalls = [], fetchQueue = [], clipboard = [];
  function nativeFetch(...args) { nativeCalls.push({ receiver: this, args }); return fetchQueue.shift(); }
  class XHR {
    constructor() { this.listeners = {}; this.responseType = ''; this.status = 200; this.responseURL = 'https://xsoar.example/incidents/search'; }
    addEventListener(name, fn, options) { (this.listeners[name] ||= []).push({ fn, once: options && options.once }); }
    removeEventListener(name, fn) { this.listeners[name] = (this.listeners[name] || []).filter(x => x.fn !== fn); }
    send(...args) { nativeCalls.push({ xhr: this, args }); return 'original-send-return'; }
    load() { const list = this.listeners.load || []; this.listeners.load = list.filter(x => !x.once); for (const x of list) x.fn.call(this); }
  }
  const window = { document, location: { origin: 'https://xsoar.example' }, fetch: nativeFetch, XMLHttpRequest: XHR, navigator: { clipboard: { writeText: async text => clipboard.push(text) } } };
  const context = vm.createContext({ window, URL, TextDecoder, TextEncoder, Blob, DecompressionStream, Uint8Array, atob, Date, Set });
  vm.runInContext(source, context);
  function elements() { const panel = body.children[0].shadowRoot.children[0]; return { host: body.children[0], status: panel.children[1], detail: panel.children[2], copy: panel.children[3].children[0], stop: panel.children[3].children[1], fallback: panel.children[4] }; }
  return { window, context, nativeFetch, XHR, nativeCalls, fetchQueue, clipboard, elements, body };
}
function response(payload, options = {}) {
  const bytes = new TextEncoder().encode(typeof payload === 'string' ? payload : JSON.stringify(payload));
  const counters = { clones: 0, reads: 0, cancelled: 0 };
  const result = {
    ok: options.ok !== false,
    url: options.url || 'https://xsoar.example/incidents/search',
    headers: { get: name => name === 'content-type' ? options.type || 'application/json' : String(bytes.length) },
    clone() {
      counters.clones++;
      let read = false;
      return { body: { getReader: () => ({ async read() { counters.reads++; if (read) return { done: true }; read = true; return { done: false, value: bytes }; }, cancel() { counters.cancelled++; return Promise.resolve(); }, releaseLock() {} }) } };
    }
  };
  Object.defineProperty(result, 'body', { get() { throw new Error('Original body must not be read'); } });
  return { result, counters };
}
async function deliver(env, payload, options) {
  const r = response(payload, options); const p = Promise.resolve(r.result); env.fetchQueue.push(p);
  const returned = env.window.fetch('/incidents/search'); assert.equal(returned, p);
  await flush(); return r;
}
(async () => {
  const env = setup();
  assert.equal(env.nativeCalls.length, 0, 'activation makes zero native requests');
  const hook = env.window.fetch;
  vm.runInContext(source, env.context);
  assert.equal(env.window.fetch, hook, 'repeat activation keeps a single fetch wrapper');
  assert.equal(env.body.children.length, 1, 'repeat activation keeps one overlay');
  const first = response(envelope(1, 117)); const p = Promise.resolve(first.result);
  env.fetchQueue.push(p); const receiver = { sentinel: true }, options = { method: 'POST', body: 'kept untouched' };
  assert.equal(env.window.fetch.call(receiver, '/incidents/search', options), p, 'original fetch Promise returned');
  assert.equal(await p, first.result, 'original Response object returned');
  await flush();
  assert.equal(env.nativeCalls.length, 1); assert.equal(env.nativeCalls[0].receiver, receiver); assert.equal(env.nativeCalls[0].args[1], options);
  assert.equal(first.counters.clones, 1); assert.equal(first.counters.reads, 2);
  assert.equal(env.elements().status.textContent, '1 / 117 cases');
  await env.elements().copy.click();
  let copied = JSON.parse(env.clipboard.at(-1)); assert.deepEqual(Object.keys(copied).sort(), ['_casePivotCapture', 'data', 'total']);
  assert.deepEqual(Object.keys(copied._casePivotCapture).sort(), ['format', 'receivedAt']);
  assert.equal(copied.data[0].id, '1'); assert.ok(!env.clipboard.at(-1).includes('xsoar.example'));
  await deliver(env, { total: 4, data: [{ id: 'config', name: 'chart' }] });
  assert.equal(env.elements().status.textContent, '1 / 117 cases', 'chart/config response ignored');
  const cross = await deliver(env, envelope(44), { url: 'https://other.example/search' });
  assert.equal(cross.counters.clones, 0, 'cross-origin response not read');
  const old = deferred(), recent = deferred(); env.fetchQueue.push(old.promise, recent.promise);
  env.window.fetch('/incidents/search'); env.window.fetch('/incidents/search');
  recent.resolve(response(envelope(3, 3)).result); await flush();
  old.resolve(response(envelope(2, 2)).result); await flush();
  assert.equal(env.elements().status.textContent, '1 / 3 cases', 'late older search cannot replace newer search');
  await deliver(env, { total: 0, data: [] });
  assert.equal(env.elements().status.textContent, '0 / 0 cases', 'zero-result response on learned endpoint clears stale count');
  await env.elements().copy.click(); assert.deepEqual(JSON.parse(env.clipboard.at(-1)).data, []);
  const xhr = new env.XHR(); xhr.responseType = 'json'; xhr.response = envelope(8, 8);
  Object.defineProperty(xhr, 'responseText', { get() { throw new Error('JSON XHR must not read responseText'); } });
  assert.equal(xhr.send('payload'), 'original-send-return'); xhr.load(); await flush();
  assert.equal(env.elements().status.textContent, '1 / 8 cases');
  const textXhr = new env.XHR(); textXhr.responseText = JSON.stringify(envelope(9, 9)); textXhr.send(); textXhr.load(); await flush();
  assert.equal(env.elements().status.textContent, '1 / 9 cases');
  const unsupported = new env.XHR(); unsupported.responseType = 'arraybuffer'; unsupported.response = new ArrayBuffer(0); unsupported.send(); unsupported.load(); await flush();
  assert.equal(env.elements().status.textContent, '1 / 9 cases');
  env.window.navigator.clipboard.writeText = async () => { throw new Error('denied'); };
  await env.elements().copy.click(); assert.equal(env.elements().fallback.hidden, false); assert.equal(env.elements().fallback.selected, true);
  assert.match(env.elements().detail.textContent, /Ctrl\+C/);
  const pending = deferred(); env.fetchQueue.push(pending.promise); env.window.fetch('/incidents/search');
  const oldElements = env.elements(); env.window[KEY].stop();
  assert.equal(env.window.fetch, env.nativeFetch); assert.equal(env.window[KEY], undefined); assert.equal(env.body.children.length, 0);
  pending.resolve(response(envelope(10, 10)).result); await flush(); assert.equal(oldElements.status.textContent, '1 / 9 cases', 'Stop prevents pending callbacks from emitting');
  const afterStop = new env.XHR(); afterStop.send('after-stop'); assert.equal(afterStop.listeners.load, undefined, 'Stop restores native XHR.send');
  const clean = setup(); await deliver(clean, { total: 0, data: [] }, { url: 'https://xsoar.example/config' });
  assert.equal(clean.elements().status.textContent, 'Waiting for case search', 'unknown empty envelope is ignored');
  await deliver(clean, { total: 0, data: [], searchAfter: null }); assert.equal(clean.elements().status.textContent, '0 / 0 cases', 'explicit search metadata accepts first zero-result search');
  const otherHook = () => {}; clean.window.fetch = otherHook; const otherSend = function () {}; clean.XHR.prototype.send = otherSend; clean.window[KEY].stop();
  assert.equal(clean.window.fetch, otherHook); assert.equal(clean.XHR.prototype.send, otherSend, 'Stop leaves later application wrappers intact');
  const compressed = setup(); const packedRows = zlib.gzipSync(JSON.stringify([caseRow(20)])).toString('base64');
  await deliver(compressed, { total: 20, data: packedRows });
  assert.equal(compressed.elements().status.textContent, '1 / 20 cases', 'gzip/base64 data array works through built-in decompression');
  const oversized = response(' '.repeat(15 * 1024 * 1024 + 1));
  oversized.result.headers.get = name => name === 'content-type' ? 'application/json' : null;
  compressed.fetchQueue.push(Promise.resolve(oversized.result)); compressed.window.fetch('/incidents/search'); await flush();
  assert.equal(oversized.counters.cancelled, 1, 'oversized stream cancels only cloned reader');
  assert.equal(compressed.elements().status.textContent, '1 / 20 cases', 'oversized response cannot replace latest snapshot');
  assert.match(compressed.elements().detail.textContent, /15 MB/);
  const rejection = deferred(); compressed.fetchQueue.push(rejection.promise); const actual = compressed.window.fetch('/incidents/search');
  const rejectionCheck = assert.rejects(actual, /native failure/); rejection.reject(new Error('native failure')); await rejectionCheck;
  compressed.window[KEY].stop();
  console.log('PASS: zero unsolicited requests; original Promise/Response/arguments preserved; clone-only read; case filtering; same-origin checks; stale ordering; zero reset; XHR formats; clipboard fallback; stop/restore; gzip-base64; 15 MB stream limit; native rejection.');
})().catch(error => { console.error(error); process.exitCode = 1; });
