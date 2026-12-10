const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');
const builtHtml = fs.readFileSync(path.join(__dirname, '..', 'dist', 'index.html'), 'utf8');
const captureScript = /<script type="application\/json" id="captureSource">([\s\S]*?)<\/script>/.exec(builtHtml);
assert.ok(captureScript, 'Run the build to embed the capture bookmarklet.');
const source = JSON.parse(captureScript[1]);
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
    getResponseHeader(name) { return name.toLowerCase() === 'content-type' ? this.contentType || null : null; }
    send(...args) { nativeCalls.push({ xhr: this, args }); return 'original-send-return'; }
    load() { const list = this.listeners.load || []; this.listeners.load = list.filter(x => !x.once); for (const x of list) x.fn.call(this); }
  }
  const window = { document, location: { origin: 'https://xsoar.example' }, fetch: nativeFetch, XMLHttpRequest: XHR, navigator: { clipboard: { writeText: async text => clipboard.push(text) } } };
  const context = vm.createContext({ window, URL, TextDecoder, TextEncoder, Blob, DecompressionStream, Uint8Array, ArrayBuffer, AbortController, atob, btoa, Date, Set });
  vm.runInContext(source, context);
  function elements() { const panel = body.children[0].shadowRoot.children[0]; return { host: body.children[0], status: panel.children[1], detail: panel.children[2], copy: panel.children[3].children[0], stop: panel.children[3].children[1], fallback: panel.children[4] }; }
  return { window, context, nativeFetch, XHR, nativeCalls, fetchQueue, clipboard, elements, body };
}
function response(payload, options = {}) {
  const bytes = payload instanceof Uint8Array ? payload : new TextEncoder().encode(typeof payload === 'string' ? payload : JSON.stringify(payload));
  const counters = { clones: 0, reads: 0, cancelled: 0 };
  const result = {
    ok: options.ok !== false,
    url: options.url || 'https://xsoar.example/incidents/search',
    headers: { get: name => name === 'content-type' ? options.type || 'application/json' : String(bytes.length) },
    clone() {
      counters.clones++;
      let read = false;
      return { body: { getReader: () => ({ async read() { counters.reads++; if (read) return { done: true }; read = true; if (options.firstRead) await options.firstRead; return { done: false, value: bytes }; }, cancel() { counters.cancelled++; return Promise.resolve(); }, releaseLock() {} }) } };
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
async function expectText(element, text, message) {
  for (let i = 0; i < 200 && element.textContent !== text; i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(element.textContent, text, message);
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
  const background = await deliver(env, envelope(45, 45), { url: 'https://xsoar.example/background/list' });
  assert.equal(background.counters.clones, 0, 'a different case endpoint is ignored after pinning');
  assert.equal(env.elements().status.textContent, '1 / 117 cases');
  const failed = await deliver(env, envelope(46, 46), { ok: false });
  assert.equal(failed.counters.clones, 0, 'failed HTTP responses are not read');
  await deliver(env, envelope(47, 47), { url: 'https://xsoar.example/incidents/search?queue=other' });
  assert.equal(env.elements().status.textContent, '1 / 47 cases', 'search filters on the confirmed path can replace the snapshot');
  const old = deferred(), recent = deferred(); env.fetchQueue.push(old.promise, recent.promise);
  env.window.fetch('/incidents/search'); env.window.fetch('/incidents/search');
  recent.resolve(response(envelope(3, 3)).result); await flush();
  old.resolve(response(envelope(2, 2)).result); await flush();
  assert.equal(env.elements().status.textContent, '1 / 3 cases', 'late older search cannot replace newer search');
  await deliver(env, { total: 3, data: [] });
  assert.equal(env.elements().status.textContent, '1 / 3 cases', 'an empty page with positive total is not a zero-result search');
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
  assert.equal(JSON.parse(env.elements().fallback.value).data[0].id, '9', 'manual copy contains the latest snapshot');
  assert.match(env.elements().detail.textContent, /Ctrl\+C/);
  const pending = deferred(); env.fetchQueue.push(pending.promise); env.window.fetch('/incidents/search');
  const pendingRead = deferred();
  const streaming = response(envelope(11, 11), { firstRead: pendingRead.promise });
  env.fetchQueue.push(Promise.resolve(streaming.result)); env.window.fetch('/incidents/search'); await flush();
  assert.equal(streaming.counters.reads, 1, 'Stop test has an active clone reader');
  const oldElements = env.elements(); env.window[KEY].stop();
  assert.equal(env.window.fetch, env.nativeFetch); assert.equal(env.window[KEY], undefined); assert.equal(env.body.children.length, 0);
  assert.equal(streaming.counters.cancelled, 1, 'Stop cancels the active clone reader');
  assert.equal(oldElements.fallback.value, '', 'Stop clears previously selected case text');
  pendingRead.resolve();
  pending.resolve(response(envelope(10, 10)).result); await flush(); assert.equal(oldElements.status.textContent, '1 / 9 cases', 'Stop prevents pending callbacks from emitting');
  const afterStop = new env.XHR(); afterStop.send('after-stop'); assert.equal(afterStop.listeners.load, undefined, 'Stop restores native XHR.send');
  vm.runInContext(source, env.context);
  await deliver(env, envelope(12, 12), { url: 'https://xsoar.example/incidents/other-search' });
  assert.equal(env.elements().status.textContent, '1 / 12 cases', 'restarting capture can pin a different endpoint');
  env.window[KEY].stop();
  const clean = setup(); await deliver(clean, { total: 0, data: [] }, { url: 'https://xsoar.example/config' });
  assert.equal(clean.elements().status.textContent, 'Waiting for case search', 'unknown empty envelope is ignored');
  await deliver(clean, { total: 0, data: [], searchAfter: null }); assert.equal(clean.elements().status.textContent, '0 / 0 cases', 'explicit search metadata accepts first zero-result search');
  const otherHook = () => {}; clean.window.fetch = otherHook; const otherSend = function () {}; clean.XHR.prototype.send = otherSend; clean.window[KEY].stop();
  assert.equal(clean.window.fetch, otherHook); assert.equal(clean.XHR.prototype.send, otherSend, 'Stop leaves later application wrappers intact');
  const racing = setup(); const queueResult = deferred(), backgroundRead = deferred();
  racing.fetchQueue.push(queueResult.promise); racing.window.fetch('/incidents/search');
  const racingBackground = await deliver(racing, envelope(14, 14), { url: 'https://xsoar.example/incidents/other-search', firstRead: backgroundRead.promise });
  queueResult.resolve(response(envelope(15, 15)).result); await flush();
  backgroundRead.resolve(); await flush();
  assert.equal(racing.elements().status.textContent, '1 / 15 cases', 'responses already reading on a different path cannot replace the pin');
  assert.equal(racingBackground.counters.cancelled, 1, 'an in-flight clone on a different path is dropped after pinning');
  racing.window[KEY].stop();
  const compressed = setup(); const packedRows = zlib.gzipSync(JSON.stringify([caseRow(20)])).toString('base64');
  await deliver(compressed, { total: 20, data: packedRows });
  await expectText(compressed.elements().status, '1 / 20 cases', 'gzip/base64 data array works through built-in decompression');
  const binaryType = 'application/octet-stream';
  const packedEnvelope = id => zlib.gzipSync(JSON.stringify(envelope(id, id)));
  await deliver(compressed, packedEnvelope(21).toString('base64'), { type: binaryType });
  await expectText(compressed.elements().status, '1 / 21 cases', 'ASCII gzip/base64 under octet-stream captures');
  await deliver(compressed, packedEnvelope(22), { type: binaryType + '; charset=binary' });
  await expectText(compressed.elements().status, '1 / 22 cases', 'raw gzip bytes under octet-stream capture');
  await deliver(compressed, JSON.stringify(packedEnvelope(23).toString('base64')));
  await expectText(compressed.elements().status, '1 / 23 cases', 'quoted gzip/base64 envelope still captures');
  const binaryXhr = new compressed.XHR(); binaryXhr.responseType = 'arraybuffer'; binaryXhr.contentType = binaryType;
  binaryXhr.response = Uint8Array.from(packedEnvelope(24)).buffer;
  binaryXhr.send(); binaryXhr.load();
  await expectText(compressed.elements().status, '1 / 24 cases', 'same-origin XHR octet-stream bytes capture');
  const unrelatedBinary = await deliver(compressed, Uint8Array.of(0xff, 0, 0xfe), { type: binaryType });
  assert.equal(unrelatedBinary.counters.clones, 1, 'allowed MIME is inspected using a clone');
  const foreignBinary = await deliver(compressed, packedEnvelope(25), { type: binaryType, url: 'https://other.example/incidents/search' });
  assert.equal(foreignBinary.counters.clones, 0, 'cross-origin binary response is never read');
  assert.equal(compressed.elements().status.textContent, '1 / 24 cases', 'unrelated and cross-origin binaries cannot replace the snapshot');
  assert.equal(compressed.elements().detail.textContent, 'Latest response unreadable. Showing the previous capture.');
  await compressed.elements().copy.click();
  assert.equal(JSON.parse(compressed.clipboard.at(-1)).data[0].id, '24', 'rejected binary leaves the previous snapshot available');
  assert.equal(compressed.nativeCalls.length, 7, 'capture makes no extra native requests for binary or packed responses');
  const largeText = ' '.repeat(15 * 1024 * 1024 + 1);
  await deliver(compressed, zlib.gzipSync(largeText), { type: binaryType });
  await expectText(compressed.elements().detail, 'Response exceeds 15 MB. Narrow the case search.', 'gzip expansion also respects the byte limit');
  assert.equal(compressed.elements().status.textContent, '1 / 24 cases', 'oversized expansion leaves the previous snapshot');
  const oversized = response(largeText);
  oversized.result.headers.get = name => name === 'content-type' ? 'application/json' : null;
  compressed.fetchQueue.push(Promise.resolve(oversized.result)); compressed.window.fetch('/incidents/search'); await flush();
  assert.equal(oversized.counters.cancelled, 1, 'oversized stream cancels only cloned reader');
  assert.equal(compressed.elements().status.textContent, '1 / 24 cases', 'oversized response cannot replace latest snapshot');
  assert.match(compressed.elements().detail.textContent, /15 MB/);
  const rejection = deferred(); compressed.fetchQueue.push(rejection.promise); const actual = compressed.window.fetch('/incidents/search');
  const rejectionCheck = assert.rejects(actual, /native failure/); rejection.reject(new Error('native failure')); await rejectionCheck;
  compressed.window[KEY].stop();
  console.log('PASS: passive requests; original Promise, Response and arguments; clone-only reads; endpoint pinning; origin checks; ordering; empty search; binary gzip and gzip-base64; unreadable response; clipboard fallback; Stop and restart; 15 MB stream and expansion limits; native rejection.');
})().catch(error => { console.error(error); process.exitCode = 1; });
