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
  const abort = new AbortController();
  const decoder = createDecoder({ maxBytes: MAX, signal: abort.signal });
  let active = true, sequence = 0, latestSequence = -1, latestText = '', pinnedPath = null, copying = false;
  const readers = new Set(), pendingXHR = new Set();
  const document = window.document;
  const host = document.createElement('div');
  host.id = 'soc-case-pivot-capture';
  host.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:2147483647;max-width:calc(100vw - 36px);';
  const root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
  const panel = document.createElement('div');
  panel.style.cssText = 'box-sizing:border-box;width:320px;max-width:100%;padding:13px;background:#1e1e2e;color:#cdd6f4;border:1px solid #45475a;box-shadow:0 5px 24px #11111b99;font:13px/1.4 "JetBrains Mono","Cascadia Code",Consolas,monospace;';
  const title = document.createElement('strong'); title.textContent = 'SOC Case Pivot capture';
  const status = document.createElement('div'); status.textContent = 'Waiting for case search';
  status.style.cssText = 'margin-top:6px;color:#89b4fa;font-size:15px;';
  const detail = document.createElement('div');
  detail.textContent = 'Use XSOAR normally. Full reload stops capture.';
  detail.style.cssText = 'margin:4px 0 9px;color:#a6adc8;font-size:11px;';
  const buttons = document.createElement('div'); buttons.style.cssText = 'display:flex;gap:7px;';
  const copy = document.createElement('button'); copy.textContent = 'Copy latest cases'; copy.disabled = true;
  const stop = document.createElement('button'); stop.textContent = 'Stop';
  for (const button of [copy, stop]) {
    button.type = 'button';
    button.style.cssText = 'font:inherit;padding:6px 9px;color:#89b4fa;background:#313244;border:1px solid #45475a;border-radius:0;cursor:pointer;';
  }
  const fallback = document.createElement('textarea');
  fallback.setAttribute('aria-label', 'Captured cases for manual copy');
  fallback.readOnly = true; fallback.hidden = true;
  fallback.style.cssText = 'box-sizing:border-box;width:100%;height:85px;margin-top:8px;font:inherit;color:#cdd6f4;background:#181825;border:1px solid #45475a;border-radius:0;';
  buttons.append(copy, stop); panel.append(title, status, detail, buttons, fallback); root.append(panel);
  (document.body || document.documentElement).append(host);

  function clearFallback() {
    if ((root.activeElement || document.activeElement) === fallback) fallback.blur();
    fallback.hidden = true;
    fallback.value = '';
  }

  function sameOriginPath(url) {
    try { const parsed = new URL(url); return parsed.origin === window.location.origin ? parsed.pathname : null; }
    catch (_) { return null; }
  }
  function canCapture(path) { return active && path !== null && (pinnedPath === null || path === pinnedPath); }
  function isBinaryType(type) { return /^\s*application\/octet-stream(?:\s*;|\s*$)/i.test(type); }
  function note(message) { if (active) detail.textContent = message; }
  function cancelReader(reader) { try { const p = reader.cancel(); if (p && p.catch) p.catch(() => {}); } catch (_) {} }
  async function readLimited(stream, path, order) {
    if (!stream || typeof stream.getReader !== 'function') return null;
    const reader = stream.getReader(); readers.add(reader);
    const chunks = [];
    let size = 0;
    try {
      while (active) {
        const chunk = await reader.read();
        if (!canCapture(path) || order < latestSequence) {
          if (active) cancelReader(reader);
          return null;
        }
        if (chunk.done) {
          const bytes = new Uint8Array(size);
          let offset = 0;
          for (const value of chunks) {
            bytes.set(value, offset);
            offset += value.byteLength;
          }
          return bytes;
        }
        size += chunk.value.byteLength;
        if (size > MAX) { cancelReader(reader); note('Response exceeds 15 MB. Narrow the case search.'); return null; }
        chunks.push(chunk.value);
      }
      return null;
    } finally { readers.delete(reader); try { reader.releaseLock(); } catch (_) {} }
  }
  function isObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
  function tooLarge(text) { return text.length > MAX || new Blob([text]).size > MAX; }
  function present(value) { return (typeof value === 'string' && value.trim() !== '') || (typeof value === 'number' && Number.isFinite(value)); }
  function isCase(row) {
    if (!isObject(row) || !present(row.id) || !(present(row.created) || present(row.occurred))) return false;
    return (typeof row.name === 'string' && row.name.trim() !== '') || isObject(row.CustomFields) || isObject(row.customFields) || isObject(row.customfields);
  }
  async function captureInput(input, order, path, format) {
    if (input === null || !canCapture(path) || order < latestSequence) return;
    try {
      const { text } = await decoder.decodeInput(input);
      let payload = JSON.parse(text);
      if (typeof payload === 'string') payload = JSON.parse((await decoder.decodeInput(payload)).text);
      payload = await decoder.decodeEnvelope(payload);
      if (!isObject(payload) || typeof payload.total !== 'number' || !Number.isFinite(payload.total) || payload.total < 0) return;
      const key = Object.prototype.hasOwnProperty.call(payload, 'data') ? 'data' : 'incidents';
      const rows = payload[key];
      if (!Array.isArray(rows) || rows.length > 50000 || !rows.every(isCase)) return;
      const hasSearchMetadata = ['searchAfter', 'searchBefore', 'notUpdated'].some(k => Object.prototype.hasOwnProperty.call(payload, k));
      if (rows.length === 0 && (payload.total !== 0 || (pinnedPath !== path && !hasSearchMetadata))) return;
      if (!canCapture(path) || order < latestSequence) return;
      const receivedAt = new Date();
      const packed = JSON.stringify({ total: payload.total, data: rows, _casePivotCapture: { receivedAt: receivedAt.toISOString(), format } });
      if (tooLarge(packed)) { note('Case snapshot exceeds 15 MB. Narrow the case search.'); return; }
      pinnedPath = path; latestSequence = order; latestText = packed;
      status.textContent = rows.length + ' / ' + payload.total + ' cases';
      detail.textContent = 'Captured ' + receivedAt.toLocaleTimeString() + '. Latest response only.';
      copy.disabled = copying;
      clearFallback();
    } catch (error) {
      if (!canCapture(path) || order < latestSequence) return;
      if (error?.code === 'INPUT_SIZE_LIMIT') {
        note('Response exceeds 15 MB. Narrow the case search.');
      } else if (pinnedPath === path) {
        note('Latest response unreadable. Showing the previous capture.');
      }
    }
  }
  function observedFetch() {
    if (!active) return originalFetch.apply(this, arguments);
    const order = ++sequence;
    const promise = originalFetch.apply(this, arguments);
    if (active && promise && typeof promise.then === 'function') {
      promise.then(response => {
        if (!active || !response || !response.ok || order < latestSequence) return;
        const path = sameOriginPath(response.url); if (!canCapture(path)) return;
        const type = response.headers && response.headers.get('content-type') || '';
        if (type && !/json|text\/plain/i.test(type) && !isBinaryType(type)) return;
        const length = Number(response.headers && response.headers.get('content-length'));
        if (length > MAX) { note('Response exceeds 15 MB. Narrow the case search.'); return; }
        let cloned; try { cloned = response.clone(); } catch (_) { return; }
        return readLimited(cloned.body, path, order).then(input => captureInput(input, order, path, 'fetch-json'));
      }).catch(() => {});
    }
    return promise;
  }
  function observedSend() {
    if (!active) return originalSend.apply(this, arguments);
    const xhr = this, order = ++sequence;
    function cleanup() {
      pendingXHR.delete(cleanup);
      try { xhr.removeEventListener('load', listener); } catch (_) {}
      try { xhr.removeEventListener('loadend', cleanup); } catch (_) {}
    }
    const listener = function () {
      cleanup();
      if (!active || xhr.status < 200 || xhr.status >= 300 || order < latestSequence) return;
      const path = sameOriginPath(xhr.responseURL); if (!canCapture(path)) return;
      try {
        let input;
        if (xhr.responseType === 'json') input = JSON.stringify(xhr.response);
        else if (!xhr.responseType || xhr.responseType === 'text') input = xhr.responseText;
        else if (xhr.responseType === 'arraybuffer' && isBinaryType(xhr.getResponseHeader('Content-Type'))) input = xhr.response;
        else return;
        if (typeof input === 'string' ? tooLarge(input) : input && input.byteLength > MAX) { note('Response exceeds 15 MB. Narrow the case search.'); return; }
        void captureInput(input, order, path, 'xhr-json');
      } catch (_) {}
    };
    try {
      xhr.addEventListener('load', listener, { once: true });
      xhr.addEventListener('loadend', cleanup, { once: true });
      pendingXHR.add(cleanup);
    } catch (_) { cleanup(); }
    try { return originalSend.apply(this, arguments); }
    catch (error) { cleanup(); throw error; }
  }
  const controller = {
    show() {
      if (!host.isConnected) (document.body || document.documentElement).append(host);
      host.hidden = false;
    },
    stop() {
      if (!active) return; active = false;
      try { if (window.fetch === observedFetch) window.fetch = originalFetch; } catch (_) {}
      try { if (proto && proto.send === observedSend) proto.send = originalSend; } catch (_) {}
      abort.abort();
      for (const reader of readers) cancelReader(reader);
      for (const cleanup of pendingXHR) cleanup();
      latestText = ''; pinnedPath = null;
      clearFallback();
      const focused = root.activeElement || document.activeElement;
      if (focused === copy || focused === stop) focused.blur();
      if (window[KEY] === controller) delete window[KEY];
      host.remove();
    }
  };
  copy.addEventListener('click', async event => {
    event.stopPropagation();
    if (!active || !latestText || copying) return;
    const text = latestText;
    const order = latestSequence;
    copying = true;
    copy.disabled = true;
    clearFallback();
    try {
      if (!window.navigator.clipboard || typeof window.navigator.clipboard.writeText !== 'function') throw new Error('Clipboard unavailable');
      await window.navigator.clipboard.writeText(text);
      if (order === latestSequence) note('Copied. Paste into Case Pivot, then Load.');
    } catch (_) {
      if (!active || order !== latestSequence) return;
      fallback.value = text;
      fallback.hidden = false;
      note('Clipboard blocked. Select the text below and copy it.');
    } finally {
      copying = false;
      if (active) copy.disabled = !latestText;
    }
  });
  stop.addEventListener('click', event => {
    event.stopPropagation();
    controller.stop();
  });
  window[KEY] = controller;
  let hooked = false;
  try { if (typeof originalFetch === 'function') { window.fetch = observedFetch; hooked = window.fetch === observedFetch; } } catch (_) {}
  try { if (proto && typeof originalSend === 'function') { proto.send = observedSend; hooked = hooked || proto.send === observedSend; } } catch (_) {}
  if (!hooked) { status.textContent = 'Capture unavailable'; detail.textContent = 'This page does not allow passive response hooks.'; }
})();
