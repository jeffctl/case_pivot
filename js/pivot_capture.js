/* SOC Case Pivot passive capture. Run as a bookmarklet in the case-search tab. */
(() => {
  'use strict';
  const KEY = '__socCasePivotCaptureV1__';
  const existing = window[KEY];
  if (existing && typeof existing.show === 'function') { existing.show(); return; }
  const MAX = 15 * 1024 * 1024;
  const originalFetch = window.fetch;
  const proto = window.XMLHttpRequest && window.XMLHttpRequest.prototype;
  const originalSend = proto && proto.send;
  let active = true, sequence = 0, latestSequence = -1, latestText = '';
  const matchedPaths = new Set(), readers = new Set();
  const document = window.document;
  const host = document.createElement('div');
  host.id = 'soc-case-pivot-capture';
  host.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:2147483647;max-width:calc(100vw - 36px);';
  const root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
  const panel = document.createElement('div');
  panel.style.cssText = 'box-sizing:border-box;width:290px;max-width:100%;padding:13px;background:#13212e;color:#edf4f8;border:1px solid #6d879c;border-radius:9px;box-shadow:0 5px 24px #0008;font:13px/1.4 system-ui,sans-serif;';
  const title = document.createElement('strong'); title.textContent = 'SOC Case Pivot capture';
  const status = document.createElement('div'); status.textContent = 'Waiting for case search';
  status.style.cssText = 'margin-top:6px;font-size:15px;';
  const detail = document.createElement('div');
  detail.textContent = 'Use XSOAR normally. Full reload stops capture.';
  detail.style.cssText = 'margin:4px 0 9px;color:#b8c9d6;font-size:11px;';
  const buttons = document.createElement('div'); buttons.style.cssText = 'display:flex;gap:7px;';
  const copy = document.createElement('button'); copy.textContent = 'Copy latest cases'; copy.disabled = true;
  const stop = document.createElement('button'); stop.textContent = 'Stop';
  for (const button of [copy, stop]) button.style.cssText = 'font:12px system-ui,sans-serif;padding:6px 9px;color:#fff;background:#234963;border:1px solid #738d9f;border-radius:4px;cursor:pointer;';
  const fallback = document.createElement('textarea');
  fallback.setAttribute('aria-label', 'Captured cases. Press Ctrl+C to copy.');
  fallback.readOnly = true; fallback.hidden = true;
  fallback.style.cssText = 'box-sizing:border-box;width:100%;height:85px;margin-top:8px;font:11px monospace;';
  buttons.append(copy, stop); panel.append(title, status, detail, buttons, fallback); root.append(panel);
  (document.body || document.documentElement).append(host);

  function sameOriginPath(url) {
    try { const parsed = new URL(url); return parsed.origin === window.location.origin ? parsed.pathname : null; }
    catch (_) { return null; }
  }
  function note(message) { if (active) detail.textContent = message; }
  function cancelReader(reader) { try { const p = reader.cancel(); if (p && p.catch) p.catch(() => {}); } catch (_) {} }
  async function readLimited(stream) {
    if (!stream || typeof stream.getReader !== 'function') return null;
    const reader = stream.getReader(); readers.add(reader);
    const decoder = new TextDecoder(); let size = 0, result = '';
    try {
      while (active) {
        const chunk = await reader.read();
        if (chunk.done) return result + decoder.decode();
        size += chunk.value.byteLength;
        if (size > MAX) { cancelReader(reader); note('Response exceeds 15 MB. Narrow the case search.'); return null; }
        result += decoder.decode(chunk.value, { stream: true });
      }
      cancelReader(reader); return null;
    } finally { readers.delete(reader); try { reader.releaseLock(); } catch (_) {} }
  }
  async function inflate(value) {
    if (typeof value !== 'string' || value.length > MAX || !/^H4sI/.test(value.trim()) || typeof DecompressionStream !== 'function') return null;
    const bytes = Uint8Array.from(atob(value.trim()), c => c.charCodeAt(0));
    const text = await readLimited(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')));
    return text === null ? null : JSON.parse(text);
  }
  function isObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
  function tooLarge(text) { return text.length > MAX || new Blob([text]).size > MAX; }
  function present(value) { return (typeof value === 'string' && value.trim() !== '') || (typeof value === 'number' && Number.isFinite(value)); }
  function isCase(row) {
    if (!isObject(row) || !present(row.id) || !(present(row.created) || present(row.occurred))) return false;
    return (typeof row.name === 'string' && row.name.trim() !== '') || isObject(row.CustomFields) || isObject(row.customFields) || isObject(row.customfields);
  }
  async function captureText(text, order, path, format) {
    if (!active || typeof text !== 'string' || tooLarge(text)) return;
    let payload;
    try {
      const trimmed = text.trim();
      payload = /^H4sI/.test(trimmed) ? await inflate(trimmed) : JSON.parse(trimmed);
      if (typeof payload === 'string') payload = await inflate(payload);
      if (!isObject(payload) || typeof payload.total !== 'number' || !Number.isFinite(payload.total) || payload.total < 0) return;
      const key = Object.prototype.hasOwnProperty.call(payload, 'data') ? 'data' : 'incidents';
      let rows = payload[key];
      if (typeof rows === 'string') rows = await inflate(rows);
      if (!Array.isArray(rows) || rows.length > 50000 || !rows.every(isCase)) return;
      const hasSearchMetadata = ['searchAfter', 'searchBefore', 'notUpdated'].some(k => Object.prototype.hasOwnProperty.call(payload, k));
      if (rows.length === 0 && (payload.total !== 0 || (!matchedPaths.has(path) && !hasSearchMetadata))) return;
      if (!active) return;
      if (rows.length) matchedPaths.add(path);
      if (order < latestSequence) return;
      const receivedAt = new Date();
      const packed = JSON.stringify({ total: payload.total, data: rows, _casePivotCapture: { receivedAt: receivedAt.toISOString(), format } });
      if (tooLarge(packed)) { note('Case snapshot exceeds 15 MB. Narrow the case search.'); return; }
      latestSequence = order; latestText = packed;
      status.textContent = rows.length + ' / ' + payload.total + ' cases';
      detail.textContent = 'Captured ' + receivedAt.toLocaleTimeString() + '. Latest response only.';
      copy.disabled = false; fallback.hidden = true; fallback.value = '';
    } catch (_) { /* Non-case JSON, unsupported encoding, or malformed data is ignored. */ }
  }
  function observedFetch() {
    const order = ++sequence;
    const promise = originalFetch.apply(this, arguments);
    if (active && promise && typeof promise.then === 'function') {
      promise.then(response => {
        if (!active || !response || !response.ok) return;
        const path = sameOriginPath(response.url); if (path === null) return;
        const type = response.headers && response.headers.get('content-type') || '';
        if (type && !/json|text\/plain/i.test(type)) return;
        const length = Number(response.headers && response.headers.get('content-length'));
        if (length > MAX) { note('Response exceeds 15 MB. Narrow the case search.'); return; }
        let cloned; try { cloned = response.clone(); } catch (_) { return; }
        return readLimited(cloned.body).then(text => captureText(text, order, path, 'fetch-json'));
      }).catch(() => {});
    }
    return promise;
  }
  function observedSend() {
    const xhr = this, order = ++sequence;
    const listener = function () {
      if (!active || xhr.status < 200 || xhr.status >= 300) return;
      const path = sameOriginPath(xhr.responseURL); if (path === null) return;
      try {
        let text;
        if (xhr.responseType === 'json') text = JSON.stringify(xhr.response);
        else if (!xhr.responseType || xhr.responseType === 'text') text = xhr.responseText;
        else return;
        if (typeof text === 'string' && tooLarge(text)) { note('Response exceeds 15 MB. Narrow the case search.'); return; }
        void captureText(text, order, path, 'xhr-json');
      } catch (_) {}
    };
    try { xhr.addEventListener('load', listener, { once: true }); } catch (_) {}
    try { return originalSend.apply(this, arguments); }
    catch (error) { try { xhr.removeEventListener('load', listener); } catch (_) {} throw error; }
  }
  const controller = {
    show() { host.hidden = false; },
    stop() {
      if (!active) return; active = false;
      try { if (window.fetch === observedFetch) window.fetch = originalFetch; } catch (_) {}
      try { if (proto && proto.send === observedSend) proto.send = originalSend; } catch (_) {}
      for (const reader of readers) cancelReader(reader);
      latestText = ''; matchedPaths.clear(); fallback.value = '';
      if (window[KEY] === controller) delete window[KEY];
      host.remove();
    }
  };
  copy.addEventListener('click', async () => {
    if (!active || !latestText) return;
    const text = latestText;
    try {
      if (!window.navigator.clipboard || typeof window.navigator.clipboard.writeText !== 'function') throw new Error('Clipboard unavailable');
      await window.navigator.clipboard.writeText(text);
      note('Copied. Switch to the pivot and choose Paste.');
    } catch (_) {
      if (!active) return;
      fallback.value = text; fallback.hidden = false; fallback.focus(); fallback.select();
      let copied = false; try { copied = document.execCommand('copy'); } catch (_) {}
      if (copied) { fallback.hidden = true; fallback.value = ''; note('Copied. Switch to the pivot and choose Paste.'); }
      else note('Clipboard blocked. Press Ctrl+C in the selected text.');
    }
  });
  stop.addEventListener('click', controller.stop);
  window[KEY] = controller;
  let hooked = false;
  try { if (typeof originalFetch === 'function') { window.fetch = observedFetch; hooked = window.fetch === observedFetch; } } catch (_) {}
  try { if (proto && typeof originalSend === 'function') { proto.send = observedSend; hooked = hooked || proto.send === observedSend; } } catch (_) {}
  if (!hooked) { status.textContent = 'Capture unavailable'; detail.textContent = 'This page does not allow passive response hooks.'; }
})();
