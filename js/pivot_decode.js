(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PivotDecode = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var DEFAULT_MAX_BYTES = 40000000;
  function record(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
  function own(value, key) { return Object.prototype.hasOwnProperty.call(value, key); }

  function createDecoder({ maxBytes = DEFAULT_MAX_BYTES, signal } = {}) {
    if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) throw new RangeError('The decoder byte limit must be a positive safe integer.');
    var maxEncodedLength = Math.ceil(maxBytes / 3) * 4 * 1.04 + 16;

    function checkAbort() {
      if (signal && signal.aborted) throw signal.reason || new DOMException('The operation was aborted.', 'AbortError');
    }

    function sizeError() {
      var limit = maxBytes === DEFAULT_MAX_BYTES ? '40 MB' : maxBytes + ' bytes';
      var error = new Error('The decoded input exceeds ' + limit + '. Export a smaller time range.');
      error.code = 'INPUT_SIZE_LIMIT';
      return error;
    }

    function decodeUTF8(bytes) {
      if (bytes.byteLength > maxBytes) throw sizeError();
      try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
      catch (e) { throw new Error('The decoded content is not valid UTF-8 text.'); }
    }

    function checkedText(text) {
      if (text.length > maxBytes || new TextEncoder().encode(text).byteLength > maxBytes) throw sizeError();
      return text;
    }

    function base64Bytes(compact) {
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(compact)) throw new Error('Invalid base64 input. Copy the complete encoded text without extra characters.');
      var data = compact.replace(/=+$/, ''), padding = compact.length - data.length, remainder = data.length % 4;
      if (remainder === 1 || (padding && (compact.length % 4 !== 0 || padding !== (4 - remainder) % 4))) {
        throw new Error('Invalid base64 length or padding. Copy the complete encoded text.');
      }
      if (Math.floor(data.length * 3 / 4) > maxBytes) throw sizeError();
      var padded = data + '='.repeat((4 - remainder) % 4), binary;
      try { binary = atob(padded); }
      catch (e) { throw new Error('Invalid base64 input. Copy the complete encoded text.'); }
      if (btoa(binary) !== padded) throw new Error('Invalid base64 padding bits. The encoded text is not canonical.');
      var bytes = new Uint8Array(binary.length);
      for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return bytes;
    }

    async function decompressGzip(bytes) {
      if (typeof DecompressionStream !== 'function') throw new Error('This browser does not support native gzip decompression. Paste uncompressed JSON or CSV instead.');
      var reader, chunks = [], length = 0;
      async function cancel() {
        try { await reader.cancel(); } catch (e) { /* The abort or size error is the useful result. */ }
      }
      try {
        reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
        if (signal) signal.addEventListener('abort', cancel, { once: true });
        checkAbort();
        while (true) {
          var next = await reader.read();
          checkAbort();
          if (next.done) break;
          length += next.value.byteLength;
          if (length > maxBytes) {
            await cancel();
            throw sizeError();
          }
          chunks.push(next.value);
        }
      } catch (e) {
        checkAbort();
        if (e && e.code === 'INPUT_SIZE_LIMIT') throw e;
        throw new Error('Gzip decompression failed. The compressed input may be incomplete or corrupt.');
      } finally {
        if (signal) signal.removeEventListener('abort', cancel);
        if (reader) reader.releaseLock();
      }
      var output = new Uint8Array(length), offset = 0;
      chunks.forEach(function (chunk) { output.set(chunk, offset); offset += chunk.byteLength; });
      return output;
    }

    async function decodeBytes(bytes, encoding) {
      if (bytes.byteLength > maxBytes) throw sizeError();
      if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
        var uncompressed = await decompressGzip(bytes);
        checkAbort();
        return { text: decodeUTF8(uncompressed), encoding: encoding === 'base64' ? 'gzip+base64' : 'gzip' };
      }
      var text = decodeUTF8(bytes);
      if (encoding === 'base64') return { text: text, encoding: 'base64' };
      var result = await decodeInput(text);
      if (result.encoding === 'plain') result.encoding = 'utf8';
      return result;
    }

    async function decodeInput(input) {
      checkAbort();
      if (typeof input !== 'string') {
        var bytes;
        if (input instanceof ArrayBuffer) bytes = new Uint8Array(input);
        else if (ArrayBuffer.isView(input)) bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
        else throw new Error('Import text, a UTF-8 file, or gzip bytes.');
        return decodeBytes(bytes, 'bytes');
      }
      if (input.length > maxEncodedLength) throw sizeError();
      var trimmed = input.replace(/^\uFEFF/, '').trim();
      var firstLine = trimmed.split(/[\r\n]/, 1)[0];
      var obviousText = /^[\[{\"]/.test(trimmed) || /[,;\t]/.test(firstLine) || /^(id|case[ _]?id|incident[ _]?id)\s*[\r\n]/i.test(trimmed);
      if (!obviousText) {
        var compact = trimmed.replace(/\s+/g, '');
        var encoded = /^H4sI/.test(compact) || /^eyJ/.test(compact) || (compact.length >= 2 && /={1,2}$/.test(compact)) || (compact.length >= 16 && /^[A-Za-z0-9+/_=-]+$/.test(compact));
        if (encoded) return decodeBytes(base64Bytes(compact), 'base64');
      }
      return { text: checkedText(input), encoding: 'plain' };
    }

    async function decodeEnvelope(value) {
      checkAbort();
      if (!record(value) || !own(value, 'total')) return value;
      var total = value.total;
      if (typeof total === 'string' && /^\d+$/.test(total)) total = Number(total);
      if (!Number.isSafeInteger(total) || total < 0) return value;
      var key = own(value, 'data') ? 'data' : 'incidents';
      var packed = own(value, key) ? value[key] : null;
      if (typeof packed !== 'string' || !/^\s*H\s*4\s*s\s*I/.test(packed)) return value;
      if (packed.length > maxEncodedLength) throw sizeError();
      var decoded = await decodeBytes(base64Bytes(packed.replace(/\s+/g, '')), 'base64');
      checkAbort();
      var rows;
      try { rows = JSON.parse(decoded.text); }
      catch (e) { throw new Error('The encoded case rows are not valid JSON. Copy the complete response body.'); }
      if (!Array.isArray(rows) || !rows.every(record)) throw new Error('The encoded case rows must be a JSON array of objects.');
      return { ...value, [key]: rows };
    }

    return { decodeInput: decodeInput, decodeEnvelope: decodeEnvelope };
  }

  return { createDecoder: createDecoder };
});
