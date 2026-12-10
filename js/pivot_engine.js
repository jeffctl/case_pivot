(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PivotCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var own = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };
  var record = function (v) { return v !== null && typeof v === 'object' && !Array.isArray(v); };
  var forbidden = new Set(['__proto__', 'prototype', 'constructor']);
  var placeholders = new Set(['', 'unknown', 'n/a', 'na', 'none', 'null', 'undefined', '-', '(none)', '(null)', '<unknown>', 'not available', 'not set']);
  var token = function (s) { return String(s).toLowerCase().replace(/[^a-z0-9]/g, ''); };
  var MAX_IMPORT_BYTES = 40000000;

  function normalize(value, ignoreCase) {
    if (value === null || value === undefined || typeof value === 'object') return '';
    if (typeof value === 'number' && !Number.isFinite(value)) return '';
    var s = String(value).trim();
    if (placeholders.has(s.toLowerCase())) return '';
    return ignoreCase ? s.toLowerCase() : s;
  }

  function reportedTotal(o, fallback) {
    if (!record(o)) return fallback === undefined ? null : fallback;
    var names = ['total', 'totalCount', 'total_count', 'totalResults', 'total_results', 'totalIncidents'];
    for (var i = 0; i < names.length; i++) {
      if (!own(o, names[i])) continue;
      var v = o[names[i]];
      if (record(v) && own(v, 'value')) v = v.value;
      if (typeof v === 'string' && /^\d+$/.test(v)) v = Number(v);
      if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) return v;
    }
    return fallback === undefined ? null : fallback;
  }

  function pathPart(k) {
    return /^[A-Za-z_$][A-Za-z0-9_$ ]*$/.test(k) ? k : '[' + JSON.stringify(k) + ']';
  }

  function joinPath(prefix, key) {
    var part = pathPart(key);
    return prefix ? prefix + (part[0] === '[' ? '' : '.') + part : part;
  }

  function jsonCandidates(value) {
    if (record(value) && record(value.log) && Array.isArray(value.log.entries)) {
      throw new Error('A HAR file contains request details and is not accepted. Copy only the individual response body containing incident rows.');
    }
    var out = [];
    var visited = 0;
    function walk(v, path, total, depth, key) {
      if (++visited > 10000 || depth > 14 || out.length >= 100) return;
      if (Array.isArray(v)) {
        if ((v.length && v.every(record)) || (!v.length && (path === '$' || /^(data|incidents|results|items|records)$/i.test(key || '')))) {
          out.push({ path: path, label: path + ' (' + v.length + ' records)', rows: v, total: total });
        }
        return;
      }
      if (!record(v)) return;
      var keys = Object.keys(v).filter(function (k) { return !forbidden.has(k); });
      var names = keys.map(token);
      var explicitID = names.includes('incidentid') || names.includes('caseid');
      var ordinaryID = names.includes('id');
      var strongSignal = names.some(function (n) { return ['created', 'occurred', 'customfields', 'incidentstatus', 'incidenttype'].includes(n); });
      if ((explicitID || (ordinaryID && strongSignal)) && !keys.some(function (k) { return /^(data|incidents|results|records|items)$/i.test(k) && Array.isArray(v[k]) && v[k].some(record); })) {
        out.push({ path: path, label: path + ' (single record)', rows: [v], total: 1 });
        return;
      }
      var nextTotal = reportedTotal(v, total);
      keys.forEach(function (k) { walk(v[k], joinPath(path, k), nextTotal, depth + 1, k); });
    }
    walk(value, '$', null, 0, '');
    if (!out.length) throw new Error('No record array found. Copy a response containing individual incident records, or import a CSV with a header row.');
    return out;
  }

  function findDelimiter(text) {
    var counts = { ',': 0, '\t': 0, ';': 0 };
    var quoted = false;
    for (var i = 0; i < text.length; i++) {
      var c = text[i];
      if (c === '"') {
        if (quoted && text[i + 1] === '"') i++;
        else quoted = !quoted;
      } else if (!quoted) {
        if (c === '\r' || c === '\n') break;
        if (own(counts, c)) counts[c]++;
      }
    }
    if (counts['\t'] > 0 && counts['\t'] >= counts[','] && counts['\t'] >= counts[';']) return '\t';
    if (counts[','] > 0) return ',';
    if (counts[';'] > 0) return ';';
    return ',';
  }

  function parseDelimited(text, delimiter) {
    var table = [], row = [], cell = '', quoted = false, afterQuote = false;
    function finishCell() { row.push(cell); cell = ''; afterQuote = false; }
    function finishRow() { finishCell(); table.push(row); row = []; }
    for (var i = 0; i < text.length; i++) {
      var c = text[i];
      if (quoted) {
        if (c === '"') {
          if (text[i + 1] === '"') { cell += '"'; i++; }
          else { quoted = false; afterQuote = true; }
        } else cell += c;
        continue;
      }
      if (c === delimiter) { finishCell(); continue; }
      if (c === '\r' || c === '\n') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        finishRow();
        continue;
      }
      if (afterQuote) {
        if (c === ' ') continue;
        throw new Error('Unexpected text after a quoted CSV field near record ' + (table.length + 1) + '.');
      }
      if (c === '"') {
        if (cell.length) throw new Error('Unexpected quote in CSV record ' + (table.length + 1) + '.');
        quoted = true;
      } else cell += c;
    }
    if (quoted) throw new Error('The CSV contains an unclosed quoted field.');
    if (cell.length || row.length || afterQuote) finishRow();
    while (table.length && table[table.length - 1].every(function (v) { return v === ''; })) table.pop();
    if (!table.length) throw new Error('The imported table is empty.');
    if (table.length === 1 && table[0].length === 1) throw new Error('Input must be JSON or a CSV/TSV table with a header row.');
    var headers = table.shift().map(function (h) { return h.trim(); });
    if (headers.some(function (h) { return !h; })) throw new Error('Every imported column needs a header.');
    if (new Set(headers).size !== headers.length) throw new Error('The table contains duplicate column names. Give each column a unique header.');
    var rows = [];
    table.forEach(function (values, idx) {
      if (values.every(function (v) { return v === ''; })) return;
      if (values.length > headers.length) throw new Error('CSV record ' + (idx + 2) + ' has more values than the header. Check the delimiter and quoting.');
      var object = Object.create(null);
      headers.forEach(function (h, j) { object[h] = j < values.length ? values[j] : ''; });
      rows.push(object);
    });
    return rows;
  }

  function parseInput(input) {
    if (typeof input !== 'string') throw new Error('Paste text or choose a text file.');
    var text = input.replace(/^\uFEFF/, '').trim();
    if (!text) throw new Error('Paste a response body or a CSV/TSV table first.');
    if (text.length > 50000000) throw new Error('This import exceeds 50 MB of text. Export a smaller time range.');
    if (text[0] === '{' || text[0] === '[') {
      var json;
      try { json = JSON.parse(text); }
      catch (e) { throw new Error('Invalid JSON. Copy the full response body. ' + e.message); }
      return { candidates: jsonCandidates(json), format: 'json' };
    }
    var delimiter = findDelimiter(text);
    var rows = parseDelimited(text, delimiter);
    return { candidates: [{ path: '$', label: 'Imported table (' + rows.length + ' records)', rows: rows, total: null }], format: delimiter === '\t' ? 'tsv' : 'csv' };
  }

  function sizeError() {
    var error = new Error('The decoded input exceeds 40 MB. Export a smaller time range.');
    error.code = 'INPUT_SIZE_LIMIT';
    return error;
  }

  function decodeUTF8(bytes) {
    if (bytes.byteLength > MAX_IMPORT_BYTES) throw sizeError();
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch (e) { throw new Error('The decoded content is not valid UTF-8 text.'); }
  }

  function checkedText(text) {
    if (text.length > MAX_IMPORT_BYTES || new TextEncoder().encode(text).byteLength > MAX_IMPORT_BYTES) throw sizeError();
    return text;
  }

  function base64Bytes(compact) {
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(compact)) throw new Error('Invalid base64 input. Copy the complete encoded text without extra characters.');
    var data = compact.replace(/=+$/, ''), padding = compact.length - data.length, remainder = data.length % 4;
    if (remainder === 1 || (padding && (compact.length % 4 !== 0 || padding !== (4 - remainder) % 4))) {
      throw new Error('Invalid base64 length or padding. Copy the complete encoded text.');
    }
    if (Math.floor(data.length * 3 / 4) > MAX_IMPORT_BYTES) throw sizeError();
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
    try {
      reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
      while (true) {
        var next = await reader.read();
        if (next.done) break;
        length += next.value.byteLength;
        if (length > MAX_IMPORT_BYTES) {
          try { await reader.cancel(); } catch (cancelError) { /* The size error is the useful result. */ }
          throw sizeError();
        }
        chunks.push(next.value);
      }
    } catch (e) {
      if (e && e.code === 'INPUT_SIZE_LIMIT') throw e;
      throw new Error('Gzip decompression failed. The compressed input may be incomplete or corrupt.');
    } finally {
      if (reader) reader.releaseLock();
    }
    var output = new Uint8Array(length), offset = 0;
    chunks.forEach(function (chunk) { output.set(chunk, offset); offset += chunk.byteLength; });
    return output;
  }

  async function decodeBytes(bytes, encoding) {
    if (bytes.byteLength > MAX_IMPORT_BYTES) throw sizeError();
    if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
      return { text: decodeUTF8(await decompressGzip(bytes)), encoding: encoding === 'base64' ? 'gzip+base64' : 'gzip' };
    }
    var text = decodeUTF8(bytes);
    if (encoding === 'base64') return { text: text, encoding: 'base64' };
    var result = await decodeInput(text);
    if (result.encoding === 'plain') result.encoding = 'utf8';
    return result;
  }

  async function decodeInput(input) {
    if (typeof input !== 'string') {
      var bytes;
      if (input instanceof ArrayBuffer) bytes = new Uint8Array(input);
      else if (ArrayBuffer.isView(input)) bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
      else throw new Error('Import text, a UTF-8 file, or gzip bytes.');
      return decodeBytes(bytes, 'bytes');
    }
    if (input.length > Math.ceil(MAX_IMPORT_BYTES / 3) * 4 * 1.04 + 16) throw sizeError();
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

  function parsedFieldFor(originalField) {
    return '@JSON[' + JSON.stringify(String(originalField)) + ']';
  }

  function flattenRows(inputRows) {
    var fields = new Set(), parsedFields = new Set(), labelNames = new Set();
    var sources = Object.create(null), jobs = [], cache = new Map();
    var limits = { maxStringBytes: 2000000, maxParsedBytes: 20000000, maxDecodeLayers: 3, maxDepth: 24, maxNodesPerValue: 50000, maxDerivedNodes: 500000, maxFields: 5000 };
    var budget = { bytes: 0, nodes: 0 };
    var metadata = { decodedValues: 0, nestedDecodedValues: 0, labelNames: 0, projectedLabels: 0, parsedFields: [], sources: sources, invalidJSONValues: 0, skippedJSONValues: 0, limits: limits };

    function stage(value, prefix, context) {
      var output = Object.create(null), queued = [], nodes = 0;
      function put(path, item, collect) {
        if (!path) return;
        if (collect && own(output, path)) output[path] = [].concat(output[path], item);
        else output[path] = item;
      }
      function enqueue(item, path, collect, fromArray, sourceKey) {
        if (typeof item !== 'string' || !/^\s*[\[{"]/.test(item)) return;
        queued.push({ value: item, path: path, collect: collect || !!context.collect, fromArray: fromArray, sourceKey: sourceKey, usedLayers: context.usedLayers || 0, countMetrics: context.countMetrics !== false, originalField: context.originalField || path, labelType: context.labelType });
      }
      function visit(item, path, depth, collect, sourceKey) {
        if (++nodes > limits.maxNodesPerValue || depth > limits.maxDepth) throw new Error('A record is too deeply nested or too large to flatten safely.');
        if (Array.isArray(item)) {
          if (item.every(function (v) { return v === null || typeof v !== 'object'; })) {
            nodes += item.length;
            if (nodes > limits.maxNodesPerValue) throw new Error('A value contains too many array members to flatten safely.');
            put(path, item.slice(), collect);
            item.forEach(function (v) { enqueue(v, path, collect, true, sourceKey); });
          } else item.forEach(function (v) { visit(v, path + '[]', depth + 1, true, sourceKey); });
          return;
        }
        if (record(item)) {
          Object.keys(item).forEach(function (key) {
            if (!forbidden.has(key)) visit(item[key], joinPath(path, key), depth + 1, collect, key);
          });
          return;
        }
        put(path, item, collect);
        enqueue(item, path, collect, false, sourceKey);
      }
      visit(value, prefix, 0, false, '');
      return { output: output, jobs: queued, nodes: nodes };
    }

    var rows = inputRows.map(function (source, rowIndex) {
      if (!record(source)) throw new Error('Each record must be an object.');
      var result = stage(source, '', { countMetrics: true });
      Object.keys(result.output).forEach(function (field) {
        fields.add(field);
        if (fields.size > limits.maxFields) throw new Error('The input has more than 5,000 distinct fields. Import a narrower incident response or table.');
      });
      result.jobs.forEach(function (job) { job.rowIndex = rowIndex; jobs.push(job); });
      return result.output;
    });

    function commit(value, prefix, rowIndex, context) {
      var result;
      try { result = stage(value, prefix, context); }
      catch (e) { return false; }
      var additions = Object.keys(result.output).filter(function (field) { return !fields.has(field); }).length;
      if (fields.size + additions > limits.maxFields || budget.nodes + result.nodes > limits.maxDerivedNodes) return false;
      budget.nodes += result.nodes;
      Object.keys(result.output).forEach(function (field) {
        fields.add(field);
        if (context.collect && own(rows[rowIndex], field)) rows[rowIndex][field] = [].concat(rows[rowIndex][field], result.output[field]);
        else rows[rowIndex][field] = result.output[field];
        if (context.kind === 'json') parsedFields.add(field);
        sources[field] = { kind: context.kind, sourceField: context.sourceField, originalField: context.originalField || context.sourceField, layers: context.usedLayers || 0 };
        if (context.labelType !== undefined) sources[field].labelType = context.labelType;
        if (context.legacy) sources[field].legacy = true;
      });
      result.jobs.forEach(function (job) { job.rowIndex = rowIndex; jobs.push(job); });
      return true;
    }

    inputRows.forEach(function (source, rowIndex) {
      if (!Array.isArray(source.labels)) return;
      var byType = new Map();
      source.labels.forEach(function (label) {
        if (!record(label) || typeof label.type !== 'string' || !label.type.trim() || !own(label, 'value')) return;
        if (!byType.has(label.type)) byType.set(label.type, []);
        byType.get(label.type).push(label.value);
        labelNames.add(label.type); metadata.projectedLabels++;
      });
      byType.forEach(function (values, type) {
        var prefix = '@Label[' + JSON.stringify(type) + ']';
        if (!commit(values.length === 1 ? values[0] : values, prefix, rowIndex, { kind: 'label', sourceField: 'labels[].value', originalField: 'labels[].value', labelType: type, countMetrics: false })) metadata.skippedJSONValues++;
      });
    });

    function decode(value, remaining) {
      var cacheKey = remaining + ':' + value;
      if (cache.has(cacheKey)) return cache.get(cacheKey);
      var originalStructured = /^\s*[\[{]/.test(value);
      if (remaining <= 0) return { status: 'limited' };
      var current = value, layers = 0, answer;
      while (typeof current === 'string' && layers < remaining) {
        if (current.length > limits.maxStringBytes) { answer = { status: 'limited' }; break; }
        var bytes = new TextEncoder().encode(current).byteLength;
        if (bytes > limits.maxStringBytes || budget.bytes + bytes > limits.maxParsedBytes) { answer = { status: 'limited' }; break; }
        budget.bytes += bytes;
        try { current = JSON.parse(current); }
        catch (e) { answer = { status: originalStructured || /^\s*[\[{]/.test(current) ? 'invalid' : 'plain' }; break; }
        layers++;
        if (Array.isArray(current) || record(current)) { answer = { status: 'ok', value: current, layers: layers }; break; }
        if (typeof current !== 'string' || !/^\s*[\[{"]/.test(current)) { answer = { status: 'plain' }; break; }
      }
      if (!answer) answer = { status: 'limited' };
      cache.set(cacheKey, answer);
      return answer;
    }

    for (var i = 0; i < jobs.length; i++) {
      var job = jobs[i];
      var decoded = decode(job.value, limits.maxDecodeLayers - job.usedLayers);
      if (decoded.status !== 'ok') {
        if (job.countMetrics && decoded.status === 'invalid') metadata.invalidJSONValues++;
        if (job.countMetrics && decoded.status === 'limited') metadata.skippedJSONValues++;
        continue;
      }
      var prefix = parsedFieldFor(job.path);
      if (job.fromArray && record(decoded.value)) prefix += '[]';
      var context = { kind: 'json', sourceField: job.path, originalField: job.originalField, labelType: job.labelType, usedLayers: job.usedLayers + decoded.layers, countMetrics: job.countMetrics, collect: job.collect || job.fromArray };
      if (commit(decoded.value, prefix, job.rowIndex, context)) {
        if (job.countMetrics && job.usedLayers === 0) metadata.decodedValues++;
        else if (job.countMetrics) metadata.nestedDecodedValues++;
      } else if (job.countMetrics) metadata.skippedJSONValues++;
      if (/^(rawjson|rawdata)$/i.test(job.sourceKey || '') && (record(decoded.value) || (Array.isArray(decoded.value) && decoded.value.some(record)))) {
        commit(decoded.value, job.path, job.rowIndex, { kind: 'json', sourceField: job.path, originalField: job.originalField, usedLayers: context.usedLayers, countMetrics: false, collect: context.collect, legacy: true });
      }
    }
    metadata.labelNames = labelNames.size;
    metadata.parsedFields = Array.from(parsedFields);
    return { rows: rows, fields: Array.from(fields), metadata: metadata, parsedFields: metadata.parsedFields, decodedCount: metadata.decodedValues };
  }

  function suggestMapping(fields, rows) {
    var aliases = {
      id: ['id', 'incidentid', 'caseid'],
      created: ['created', 'createdtime', 'creationtime', 'datecreated'],
      occurred: ['occurred', 'occurredtime', 'eventtime', 'timestamp'],
      rule: ['splunkoriginalsource', 'detectionrulename', 'detectionrule', 'correlationsearchname', 'searchname', 'signature', 'rule', 'rulename'],
      entity: ['riskobject', 'entity', 'entityname', 'affectedentity'],
      entityType: ['riskobjecttype', 'entitytype'],
      owner: ['owner', 'assignedto', 'assignee', 'caseowner'],
      status: ['status', 'casestatus', 'incidentstatus'],
      urgency: ['urgency', 'notableurgency', 'priorityrating', 'priority', 'severity'],
      title: ['name', 'incidentname', 'casename', 'title'],
      host: ['targethostname', 'sourcehostname', 'hostname', 'host', 'endpointname', 'computername', 'devicename', 'desthostname', 'destinationhostname', 'hosts'],
      user: ['targetuser', 'targetusername', 'sourceuser', 'sourceusername', 'username', 'user', 'accountname', 'userid', 'email', 'useremail'],
      destIP: ['destinationip', 'destip', 'dstip', 'remoteip', 'targetip', 'targetipaddress'],
      filename: ['filename', 'processname', 'imagefilename', 'imagename'],
      filepath: ['filepath', 'processpath', 'imagepath'],
      hash: ['filesha256', 'sha256', 'filehash', 'processsha256', 'processhash', 'filesha1', 'sha1', 'filemd5', 'md5', 'hash'],
      commandline: ['commandline', 'processcommandline', 'cmdline']
    };
    var result = {};
    var hasRows = Array.isArray(rows) && rows.length > 0;
    function leaf(f) {
      var parts = String(f).split('.');
      return token(parts[parts.length - 1].replace(/\[\]/g, ''));
    }
    function usable(value, role) {
      if (Array.isArray(value)) return value.some(function (v) { return usable(v, role); });
      var s = normalize(value);
      if (!s) return false;
      if (role === 'host' && (typeof value === 'boolean' || /^[+-]?\d+(?:\.\d+)?$/.test(s))) return false;
      if (['filename', 'filepath', 'hash', 'commandline'].includes(role) && /^\(["']-+["']\)$/.test(s)) return false;
      return true;
    }
    Object.keys(aliases).forEach(function (role) {
      var best = '', score = Infinity;
      fields.forEach(function (f) {
        var full = token(f);
        var idx = aliases[role].indexOf(full);
        var top = !/[.\[\]]/.test(f);
        if (role === 'id' && !top) return;
        if (idx < 0 && role !== 'id') idx = aliases[role].indexOf(leaf(f));
        if (idx < 0) return;
        var coverage = hasRows ? rows.filter(function (r) { return usable(r[f], role); }).length : 0;
        if (hasRows && !coverage && role !== 'owner') return;
        var pathCost = top ? 0 : /^customfields\./i.test(f) ? 1 : 3;
        var candidateScore;
        if (hasRows && (role === 'host' || role === 'user')) {
          candidateScore = (1 - coverage / rows.length) * 100 + idx + pathCost;
        } else candidateScore = idx * 10 + pathCost - (hasRows ? coverage / rows.length : 0);
        if (role === 'urgency' && /^customfields\.urgency$/i.test(f)) candidateScore -= 20;
        if (candidateScore < score) { score = candidateScore; best = f; }
      });
      result[role] = best;
    });
    result.time = result.occurred;
    result.artifact = result.hash || result.filename || result.filepath || '';
    return result;
  }

  function selectCandidate(parsed) {
    if (!parsed || !Array.isArray(parsed.candidates)) return -1;
    var ranked = [];
    parsed.candidates.forEach(function (candidate, index) {
      if (!candidate || !Array.isArray(candidate.rows) || !candidate.rows.length) return;
      var flat, mapping;
      try { flat = flattenRows(candidate.rows); mapping = suggestMapping(flat.fields, flat.rows); }
      catch (e) { return; }
      if (!mapping.id) return;
      var identified = flat.rows.filter(function (row) { return normalize(row[mapping.id]) !== ''; }).length;
      if (identified / flat.rows.length < 0.8) return;
      var names = new Set(flat.fields.filter(function (f) { return !/[.\[\]]/.test(f); }).map(token));
      var explicitID = /^(caseid|incidentid)$/.test(token(mapping.id));
      var customFields = flat.fields.some(function (f) { return /^customfields\./i.test(f); });
      var namedCases = /(?:^|\.)(incidents|cases)(?:$|\[)/i.test(candidate.path || '');
      var hasTimes = !!mapping.created && !!mapping.occurred;
      var caseAttributes = [mapping.rule, mapping.entity, mapping.status, mapping.owner, mapping.created, mapping.occurred].filter(Boolean).length;
      var chartFields = ['count', 'total', 'value', 'bucket', 'key'].some(function (name) { return names.has(name); });
      var strongSchema = (customFields && (!!mapping.created || !!mapping.occurred)) || (hasTimes && !!mapping.title);
      var plainTable = (parsed.format === 'csv' || parsed.format === 'tsv') && !!mapping.rule && !chartFields;
      if (!strongSchema && !(explicitID && caseAttributes >= 1 && !chartFields) && !(namedCases && caseAttributes >= 2 && !chartFields) && !plainTable) return;
      var score = (strongSchema ? 100 : 0) + (customFields ? 30 : 0) + (hasTimes ? 20 : 0) + (explicitID ? 10 : 0) + (namedCases ? 10 : 0) + caseAttributes;
      ranked.push({ index: index, score: score });
    });
    ranked.sort(function (a, b) { return b.score - a.score; });
    if (!ranked.length || (ranked.length > 1 && ranked[0].score - ranked[1].score < 15)) return -1;
    return ranked[0].index;
  }

  function splitEvidenceList(value) {
    var output = [], seen = new Set();
    function add(v) {
      if (Array.isArray(v)) { v.forEach(add); return; }
      var s = normalize(v);
      if (!s) return;
      var lines = s.split(/\r?\n/).map(function (line) { return line.trim(); }).filter(Boolean);
      var isList = lines.length >= 2 && lines.every(function (line) { return line[0] === '-' && line.slice(1).trim().length > 0; });
      var values = isList ? lines.map(function (line) { return line.slice(1).trim(); }) : [s];
      values.forEach(function (item) { if (normalize(item) && !seen.has(item)) { seen.add(item); output.push(item); } });
    }
    add(value);
    return output;
  }

  function stableRow(row) {
    return JSON.stringify(Object.keys(row).sort().map(function (k) { return [k, row[k]]; }));
  }

  function buildCases(flatRows, mapping) {
    if (!mapping || !mapping.id) throw new Error('Choose the Case ID field before grouping.');
    var map = new Map(), missingId = 0, duplicateIds = 0, conflictingDuplicates = 0;
    flatRows.forEach(function (row) {
      var rawID = row[mapping.id];
      var id = (typeof rawID === 'string' || typeof rawID === 'number') ? normalize(rawID, false) : '';
      if (!id) { missingId++; return; }
      if (map.has(id)) {
        duplicateIds++;
        if (stableRow(map.get(id).fields) !== stableRow(row)) conflictingDuplicates++;
      }
      map.set(id, { id: id, fields: row });
    });
    return { cases: Array.from(map.values()), missingId: missingId, duplicateIds: duplicateIds, conflictingDuplicates: conflictingDuplicates };
  }

  function parseTime(value, options) {
    options = options || {};
    if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
    if (typeof value === 'number') return Number.isFinite(value) && Math.abs(value) >= 100000000000 && Math.abs(value) <= 8640000000000000 ? value : null;
    if (typeof value !== 'string') return null;
    var text = value.trim().replace(/\s+(UTC|GMT)$/i, 'Z');
    if (!text) return null;
    var weekday = null;
    var rfc = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun),\s+(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{4})\s+(.+)$/i.exec(text);
    if (rfc) {
      weekday = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(rfc[1].toLowerCase());
      var rfcMonth = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(rfc[3].toLowerCase()) + 1;
      text = rfc[4] + '-' + rfcMonth + '-' + rfc[2] + ' ' + rfc[5];
    }
    var dateMatch = /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})([\s\S]*)$/.exec(text);
    var y, mo, d, rest;
    if (dateMatch) {
      y = +dateMatch[1]; mo = +dateMatch[3]; d = +dateMatch[4]; rest = dateMatch[5];
    } else {
      var order = options.dateOrder || 'YMD';
      if (order !== 'MDY' && order !== 'DMY') return null;
      dateMatch = /^(\d{1,2})([-/])(\d{1,2})\2(\d{4})([\s\S]*)$/.exec(text);
      if (!dateMatch) return null;
      y = +dateMatch[4]; mo = +(order === 'MDY' ? dateMatch[1] : dateMatch[3]); d = +(order === 'MDY' ? dateMatch[3] : dateMatch[1]); rest = dateMatch[5];
    }
    var time = /^(?:[Tt\s]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?\s*(AM|PM)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i.exec(rest);
    if (!time) return null;
    var h = +(time[1] || 0), mi = +(time[2] || 0), se = +(time[3] || 0), ms = +((time[4] || '').slice(0, 3).padEnd(3, '0'));
    if (time[5]) {
      if (h < 1 || h > 12) return null;
      h = h % 12 + (time[5].toUpperCase() === 'PM' ? 12 : 0);
    }
    if (y < 1 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || se > 59) return null;
    var wall = new Date(0);
    wall.setUTCFullYear(y, mo - 1, d); wall.setUTCHours(h, mi, se, ms);
    if (wall.getUTCFullYear() !== y || wall.getUTCMonth() !== mo - 1 || wall.getUTCDate() !== d) return null;
    if (weekday !== null && wall.getUTCDay() !== weekday) return null;
    var zone = time[6];
    if (zone) {
      if (zone.toUpperCase() === 'Z') return wall.getTime();
      var zoneMatch = /^([+-])(\d{2}):?(\d{2})$/.exec(zone);
      var zh = +zoneMatch[2], zm = +zoneMatch[3];
      if (zh > 23 || zm > 59) return null;
      return wall.getTime() - (zoneMatch[1] === '+' ? 1 : -1) * (zh * 60 + zm) * 60000;
    }
    var chosenZone = options.timeZone || 'UTC';
    if (chosenZone === 'UTC') return wall.getTime();
    if (chosenZone !== 'local') return null;
    var local = new Date(0);
    local.setFullYear(y, mo - 1, d); local.setHours(h, mi, se, ms);
    if (local.getFullYear() !== y || local.getMonth() !== mo - 1 || local.getDate() !== d || local.getHours() !== h || local.getMinutes() !== mi || local.getSeconds() !== se) return null;
    return local.getTime();
  }

  function valuesFor(value, ignoreCase) {
    var seen = new Set();
    function add(v) {
      if (Array.isArray(v)) v.forEach(add);
      else {
        var s = normalize(v, ignoreCase);
        if (s !== '') seen.add(s);
      }
    }
    add(value);
    return Array.from(seen);
  }

  function arrayAncestors(field, sourceDepth) {
    var path = String(field), ancestors = [], quoted = false;
    sourceDepth = sourceDepth || 0;
    if (sourceDepth < 8) {
      var derived = /^@JSON\[("(?:[^"\\]|\\.)*")\]/.exec(path);
      if (derived) {
        try { ancestors = arrayAncestors(JSON.parse(derived[1]), sourceDepth + 1); } catch (e) { /* A literal non-matching field is scanned below. */ }
      }
    }
    for (var i = 0; i < path.length; i++) {
      var c = path[i];
      if (quoted) {
        if (c === '\\') i++;
        else if (c === '"') quoted = false;
      } else if (c === '"') quoted = true;
      else if (c === '[' && path[i + 1] === ']') {
        ancestors.push(path.slice(0, i + 2));
        i++;
      }
    }
    return Array.from(new Set(ancestors));
  }

  function rejectUnpairedArrayFields(fields) {
    var selectedAncestors = new Map();
    fields.forEach(function (field) {
      arrayAncestors(field).forEach(function (ancestor) {
        if (selectedAncestors.has(ancestor)) {
          throw new Error('Cannot combine "' + selectedAncestors.get(ancestor) + '" and "' + field + '" because both come from array "' + ancestor + '". Flattening does not preserve which values belong to the same array element. Select a single leaf from this array or export scalar columns.');
        }
        selectedAncestors.set(ancestor, field);
      });
    });
  }

  function groupCases(inputCases, inputFields, options) {
    options = options || {};
    var fields = Array.from(new Set(inputFields.filter(Boolean)));
    if (!fields.length) throw new Error('Choose at least one grouping field.');
    rejectUnpairedArrayFields(fields);
    var windowMinutes = Number(options.windowMinutes || 0);
    if (!Number.isFinite(windowMinutes) || windowMinutes < 0) throw new Error('The time window must be zero or a positive number of minutes.');
    if (windowMinutes && !options.timeField) throw new Error('Choose a timestamp field before applying a time window.');
    var input = Array.from(new Map(inputCases.map(function (c) { return [c.id, c]; })).values());
    var buckets = new Map(), unmatched = [], invalidTimes = 0, truncated = 0;
    input.forEach(function (c) {
      var timestamp = options.timeField ? parseTime(c.fields[options.timeField], options) : null;
      if (options.timeField && timestamp === null) invalidTimes++;
      var values = fields.map(function (f) { return valuesFor(c.fields[f], !!options.ignoreCase); });
      if (values.some(function (v) { return !v.length; }) || (windowMinutes && timestamp === null)) { unmatched.push(c); return; }
      var product = values.reduce(function (n, v) { return n * v.length; }, 1);
      if (product > 100) truncated++;
      var combinations = [[]];
      values.forEach(function (list) {
        var next = [];
        outer: for (var i = 0; i < combinations.length; i++) {
          for (var j = 0; j < list.length; j++) {
            next.push(combinations[i].concat([list[j]]));
            if (next.length >= 100) break outer;
          }
        }
        combinations = next;
      });
      combinations.forEach(function (combo) {
        var key = JSON.stringify(fields.map(function (f, i) { return [f, combo[i]]; }));
        if (!buckets.has(key)) buckets.set(key, { key: key, values: combo, members: new Map() });
        buckets.get(key).members.set(c.id, { value: c, time: timestamp });
      });
    });
    var groups = [];
    function finish(bucket, members, suffix) {
      var validTimes = members.map(function (m) { return m.time; }).filter(function (v) { return v !== null; });
      groups.push({
        key: bucket.key + (suffix || ''), values: bucket.values.slice(),
        caseIds: members.map(function (m) { return m.value.id; }), cases: members.map(function (m) { return m.value; }),
        count: members.length,
        first: validTimes.length ? validTimes.reduce(function (a, b) { return Math.min(a, b); }, Infinity) : null,
        last: validTimes.length ? validTimes.reduce(function (a, b) { return Math.max(a, b); }, -Infinity) : null,
        unknownTimes: members.length - validTimes.length
      });
    }
    buckets.forEach(function (bucket) {
      var members = Array.from(bucket.members.values()).sort(function (a, b) {
        if (a.time === null && b.time !== null) return 1;
        if (b.time === null && a.time !== null) return -1;
        var difference = (a.time || 0) - (b.time || 0);
        return difference || (a.value.id < b.value.id ? -1 : a.value.id > b.value.id ? 1 : 0);
      });
      if (!windowMinutes) { finish(bucket, members, ''); return; }
      var batch = [], anchor = null;
      members.forEach(function (m) {
        if (anchor === null || m.time - anchor > windowMinutes * 60000) {
          if (batch.length) finish(bucket, batch, '::window:' + anchor);
          batch = []; anchor = m.time;
        }
        batch.push(m);
      });
      if (batch.length) finish(bucket, batch, '::window:' + anchor);
    });
    groups.sort(function (a, b) {
      if (a.count !== b.count) return b.count - a.count;
      var aa = JSON.stringify(a.values), bb = JSON.stringify(b.values);
      return aa < bb ? -1 : aa > bb ? 1 : (a.first || 0) - (b.first || 0);
    });
    return { groups: groups, unmatched: unmatched, invalidTimes: invalidTimes, truncated: truncated };
  }

  function escapeCSV(inputRows) {
    var rows = inputRows;
    if (rows.length && !Array.isArray(rows[0]) && record(rows[0])) {
      var columns = Array.from(new Set(rows.reduce(function (a, r) { return a.concat(Object.keys(r)); }, [])));
      rows = [columns].concat(rows.map(function (r) { return columns.map(function (k) { return r[k]; }); }));
    }
    function cell(v) {
      var s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
      if (typeof v !== 'number' && (/^[\u0000-\u0020\uFEFF]*[=+\-@]/.test(s) || /^[\t\r\n]/.test(s))) s = "'" + s;
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return '\uFEFF' + rows.map(function (row) {
      if (!Array.isArray(row)) throw new Error('CSV rows must be arrays or records.');
      return row.map(cell).join(',');
    }).join('\r\n');
  }

  return { decodeInput: decodeInput, parseInput: parseInput, selectCandidate: selectCandidate, flattenRows: flattenRows, parsedFieldFor: parsedFieldFor, suggestMapping: suggestMapping, splitEvidenceList: splitEvidenceList, buildCases: buildCases, normalize: normalize, parseTime: parseTime, groupCases: groupCases, escapeCSV: escapeCSV };
});
