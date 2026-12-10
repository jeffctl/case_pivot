'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const P = require('../js/pivot_engine.js');
const { createDecoder } = require('../js/pivot_decode.js');
const samplesDir = path.join(__dirname, '..', '.local_samples');
let passed = 0;
function test(name, fn) {
  try { fn(); passed++; process.stdout.write('PASS ' + name + '\n'); }
  catch (e) { process.stderr.write('FAIL ' + name + '\n'); throw e; }
}
const cases = rows => P.buildCases(P.flattenRows(rows).rows, { id: 'id' }).cases;

test('CSV handles BOM, commas, escaped quotes, CRLF and multiline fields', () => {
  const result = P.parseInput('\uFEFFID,Rule,Details\r\n101,"A,B","line 1\r\nline ""2"""\r\n102,C,plain\r\n');
  assert.equal(result.format, 'csv');
  assert.equal(result.candidates[0].rows[0].Rule, 'A,B');
  assert.equal(result.candidates[0].rows[0].Details, 'line 1\r\nline "2"');
  assert.equal(result.candidates[0].rows.length, 2);
});
test('TSV and semicolon imports preserve header mapping', () => {
  assert.equal(P.parseInput('ID\tRisk Object\n1\thost$').format, 'tsv');
  assert.equal(P.parseInput('ID;Rule\n1;abc').candidates[0].rows[0].Rule, 'abc');
});
test('Malformed JSON cannot become a pretend CSV import', () => {
  assert.throws(() => P.parseInput('{"data": [}'), /Invalid JSON/);
});
test('Duplicate headers, extra cells and unclosed quotes fail explicitly', () => {
  assert.throws(() => P.parseInput('ID,ID\n1,2'), /duplicate column/);
  assert.throws(() => P.parseInput('ID,Rule\n1,a,unexpected'), /more values/);
  assert.throws(() => P.parseInput('ID,Rule\n1,"a'), /unclosed/);
});
test('Nested response candidates preserve response total and original records', () => {
  const r = P.parseInput('{"response":{"total":40,"data":[{"id":"101","CustomFields":{"riskobject":"A"}}]}}');
  assert.equal(r.candidates[0].path, '$.response.data');
  assert.equal(r.candidates[0].total, 40);
  const flat = P.flattenRows(r.candidates[0].rows);
  assert.equal(flat.rows[0]['CustomFields.riskobject'], 'A');
  assert.equal(P.suggestMapping(flat.fields).entity, 'CustomFields.riskobject');
});
test('Empty JSON result set remains selectable', () => {
  const c = P.parseInput('{"total":0,"data":[]}').candidates[0];
  assert.equal(c.rows.length, 0); assert.equal(c.total, 0);
});
test('Singleton incident records are supported', () => {
  assert.equal(P.parseInput('{"incident":{"id":"101","created":"2026-12-09"}}').candidates[0].rows.length, 1);
});
test('Singleton incident with label objects keeps the incident as the record', () => {
  const c = P.parseInput('{"id":"101","created":"2026-12-09","labels":[{"type":"Origin","value":"Test"}]}').candidates[0];
  assert.equal(c.path, '$'); assert.equal(c.rows[0].id, '101');
});
test('Aggregate chart labels and counts never invent incident IDs', () => {
  const flat = P.flattenRows(P.parseInput('{"data":[{"name":"Rule A","count":26}]}').candidates[0].rows);
  assert.equal(P.suggestMapping(flat.fields).id, '');
  assert.equal(P.suggestMapping(flat.fields).rule, '');
  const built = P.buildCases(flat.rows, { id: 'id' });
  assert.equal(built.cases.length, 0); assert.equal(built.missingId, 1);
});
test('HAR is refused instead of importing request-bearing data', () => {
  assert.throws(() => P.parseInput('{"log":{"entries":[]}}'), /HAR/);
});
test('Nested ID values are not suggested as the case ID', () => {
  assert.equal(P.suggestMapping(['event.id', 'CustomFields.host', 'Incident ID']).id, 'Incident ID');
  assert.equal(P.suggestMapping(['event.id']).id, '');
});
test('Flattening preserves scalar arrays and expands object arrays and rawJSON', () => {
  const f = P.flattenRows([{ id: '1', users: ['a', 'b'], matches: [{ host: 'a' }, { host: 'b' }], rawJSON: '{"process":{"name":"a.exe"}}' }]).rows[0];
  assert.deepEqual(f.users, ['a', 'b']);
  assert.deepEqual(f['matches[].host'], ['a', 'b']);
  assert.equal(f['rawJSON.process.name'], 'a.exe');
});
test('Literal dotted keys cannot overwrite nested paths', () => {
  const f = P.flattenRows([{ 'a.b': 'literal', a: { b: 'nested' } }]).rows[0];
  assert.equal(f['["a.b"]'], 'literal'); assert.equal(f['a.b'], 'nested');
});
test('Prototype keys cannot mutate any object prototype', () => {
  const flat = P.flattenRows(JSON.parse('[{"id":"1","__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}}]'));
  assert.equal({}.polluted, undefined);
  assert.deepEqual(flat.fields, ['id']);
});
test('Missing IDs excluded and duplicate IDs explicitly use last row', () => {
  const b = P.buildCases(P.flattenRows([{ id: '1', rule: 'A' }, { id: '1', rule: 'A' }, { id: '1', rule: 'B' }, { id: 'unknown' }, { rule: 'A' }]).rows, { id: 'id' });
  assert.equal(b.cases.length, 1); assert.equal(b.cases[0].fields.rule, 'B');
  assert.equal(b.duplicateIds, 2); assert.equal(b.conflictingDuplicates, 1); assert.equal(b.missingId, 2);
});
test('Normalization drops placeholders but preserves false, zero, domains and dollars', () => {
  ['unknown', ' n/a ', 'NONE', null, undefined, '-'].forEach(v => assert.equal(P.normalize(v), ''));
  assert.equal(P.normalize(false), 'false'); assert.equal(P.normalize(0), '0');
  assert.equal(P.normalize(' DOMAIN\\Host$ '), 'DOMAIN\\Host$');
});
test('Host and host-dollar remain distinct and entity types prevent accidental matches', () => {
  const c = cases([{ id: '1', entity: 'host', type: 'user' }, { id: '2', entity: 'host$', type: 'user' }, { id: '3', entity: 'host', type: 'system' }]);
  assert.equal(P.groupCases(c, ['entity']).groups.length, 2);
  assert.equal(P.groupCases(c, ['entity', 'type']).groups.length, 3);
});
test('Case-folding is opt in and preserves other identity structure', () => {
  const c = cases([{ id: '1', entity: 'HOST' }, { id: '2', entity: 'host' }]);
  assert.equal(P.groupCases(c, ['entity']).groups.length, 2);
  assert.equal(P.groupCases(c, ['entity'], { ignoreCase: true }).groups[0].count, 2);
});
test('Arrays create exact shared pivots without repeated-case inflation', () => {
  const c = cases([{ id: '1', host: ['a', 'a', 'b'] }, { id: '2', host: ['a', 'c'] }]);
  const g = P.groupCases(c, ['host']);
  assert.equal(g.groups[0].count, 2); assert.deepEqual(g.groups[0].values, ['a']);
  assert.deepEqual(g.groups[0].caseIds, ['1', '2']);
});
test('Paired object-array leaves cannot invent a shared tuple', () => {
  const c = cases([
    { id: 'A', events: [{ host: 'a', ip: 'x' }, { host: 'b', ip: 'y' }] },
    { id: 'B', events: [{ host: 'a', ip: 'y' }] }
  ]);
  assert.throws(() => P.groupCases(c, ['events[].host', 'events[].ip']), /Select a single leaf from this array or export scalar columns/);
  assert.equal(P.groupCases(c, ['events[].host']).groups[0].count, 2);
});
test('Shared outer or nested object arrays reject paired leaves', () => {
  const c = cases([{ id: 'A', events: [{ sources: [{ host: 'a', ip: 'x' }], targets: [{ ip: 'y' }] }] }]);
  assert.throws(() => P.groupCases(c, ['events[].sources[].host', 'events[].sources[].ip']), /both come from array/);
  assert.throws(() => P.groupCases(c, ['events[].sources[].host', 'events[].targets[].ip']), /both come from array/);
});
test('Independent scalar arrays remain valid case-level combinations', () => {
  const c = cases([{ id: 'A', hosts: ['a', 'b'], ips: ['x', 'y'] }]);
  assert.equal(P.groupCases(c, ['hosts', 'ips']).groups.length, 4);
});
test('Literal scalar column names containing array syntax do not trigger the guard', () => {
  const flat = P.flattenRows([{ id: 'A', 'events[].host': 'a', 'events[].ip': 'x' }]);
  const c = P.buildCases(flat.rows, { id: 'id' }).cases;
  assert.equal(P.groupCases(c, ['["events[].host"]', '["events[].ip"]']).groups.length, 1);
});
test('Trailing array path markers stay intact and aliases still resolve', () => {
  assert.equal(P.suggestMapping(['CustomFields.riskobject[]']).entity, 'CustomFields.riskobject[]');
  const c = [{ id: 'A', fields: { 'events[].host[]': ['a', 'b'], 'events[].ip': ['x', 'y'] } }];
  assert.throws(() => P.groupCases(c, ['events[].host[]', 'events[].ip']), /both come from array/);
  assert.equal(P.groupCases(c, ['events[].host[]']).groups.length, 2);
});
test('All selected fields must match and missing values stay unmatched', () => {
  const c = cases([{ id: '1', rule: 'A', host: 'a' }, { id: '2', rule: 'A', host: 'b' }, { id: '3', rule: 'A', host: 'unknown' }]);
  const g = P.groupCases(c, ['rule', 'host']);
  assert.equal(g.groups.length, 2); assert.equal(g.unmatched[0].id, '3');
});
test('No transitive clustering across different exact value groups', () => {
  const c = cases([{ id: '1', host: ['a'] }, { id: '2', host: ['a', 'b'] }, { id: '3', host: ['b'] }]);
  const g = P.groupCases(c, ['host']);
  assert.equal(g.groups.length, 2); assert.ok(g.groups.every(v => v.count === 2));
});
test('Array combination cap is reported', () => {
  const c = cases([{ id: '1', a: Array.from({ length: 11 }, (_, i) => 'a' + i), b: Array.from({ length: 11 }, (_, i) => 'b' + i) }]);
  const g = P.groupCases(c, ['a', 'b']);
  assert.equal(g.groups.length, 100); assert.equal(g.truncated, 1);
});
test('Timestamps respect explicit offsets, UTC and 24-hour multiline text', () => {
  const expected = Date.UTC(2026, 11, 9, 19, 4, 45);
  assert.equal(P.parseTime('2026-12-09T12:04:45-07:00'), expected);
  assert.equal(P.parseTime('2026/12/09\n19:04:45'), expected);
  assert.equal(P.parseTime('2026-12-09T19:04:45Z', { timeZone: 'local' }), expected);
  assert.equal(P.parseTime('2026-12-09 19:04:45 UTC'), expected);
});
test('Ambiguous dates require selected order and rollover dates fail', () => {
  assert.equal(P.parseTime('12/09/2026 19:04:45'), null);
  assert.equal(P.parseTime('12/09/2026 19:04:45', { dateOrder: 'MDY' }), Date.UTC(2026, 11, 9, 19, 4, 45));
  assert.equal(P.parseTime('12/09/2026 19:04:45', { dateOrder: 'DMY' }), Date.UTC(2026, 8, 12, 19, 4, 45));
  ['2026-02-29', '2026-13-09', '2026-04-31', '2026-12-09T24:01:00Z', '2026-12-09T01:61:00Z'].forEach(v => assert.equal(P.parseTime(v), null));
  assert.equal(P.parseTime('2024-02-29'), Date.UTC(2024, 1, 29));
});
test('Local timestamps use the explicitly requested local zone', () => {
  const prior = process.env.TZ; process.env.TZ = 'America/Phoenix';
  assert.equal(P.parseTime('2026-12-09 12:00:00', { timeZone: 'local' }), Date.UTC(2026, 11, 9, 19));
  if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior;
});
test('Time windows anchor to first event instead of chaining gaps', () => {
  const c = cases([{ id: '1', rule: 'A', t: '2026-12-09T00:00:00Z' }, { id: '2', rule: 'A', t: '2026-12-09T00:09:00Z' }, { id: '3', rule: 'A', t: '2026-12-09T00:18:00Z' }, { id: '4', rule: 'A', t: 'bad' }]);
  const g = P.groupCases(c, ['rule'], { timeField: 't', windowMinutes: 10 });
  assert.deepEqual(g.groups.map(v => v.count), [2, 1]);
  assert.equal(g.unmatched[0].id, '4'); assert.equal(g.invalidTimes, 1);
  assert.equal(g.groups[0].last - g.groups[0].first, 9 * 60000);
  const all = P.groupCases(c, ['rule'], { timeField: 't' });
  assert.equal(all.groups[0].count, 4); assert.equal(all.groups[0].unknownTimes, 1);
});
test('Window endpoint is inclusive and absent time field rejects windowing', () => {
  const c = cases([{ id: '1', rule: 'A', t: '2026-12-09T00:00:00Z' }, { id: '2', rule: 'A', t: '2026-12-09T00:10:00Z' }]);
  assert.equal(P.groupCases(c, ['rule'], { timeField: 't', windowMinutes: 10 }).groups[0].count, 2);
  assert.throws(() => P.groupCases(c, ['rule'], { windowMinutes: 10 }), /timestamp/);
});
test('CSV export prevents formula injection including whitespace and controls', () => {
  const text = P.escapeCSV([['Case ID', 'Value'], ['1', '=HYPERLINK("x")'], ['2', '  +SUM(A1:A2)'], ['3', '\t@evil'], ['4', '\ntext'], ['5', -3]]);
  assert.ok(text.startsWith('\uFEFF'));
  assert.ok(text.includes('"\'=HYPERLINK(""x"")"'));
  assert.ok(text.includes('"\'  +SUM(A1:A2)"'));
  assert.ok(text.includes('"\'\t@evil"'));
  assert.ok(text.includes('"\'\ntext"'));
  assert.ok(text.endsWith('"5","-3"'));
});
test('Object CSV export includes a stable union of fields', () => {
  const text = P.escapeCSV([{ ID: '1', Rule: 'a' }, { ID: '2', Host: 'b' }]);
  assert.ok(text.startsWith('\uFEFF"ID","Rule","Host"'));
});
test('Verified XSOAR rule and urgency override generic title and numeric severity', () => {
  const flat = P.flattenRows([{ id: '1', created: '2026-12-09T19:00:00Z', occurred: '2026-12-09T18:00:00Z', severity: 1, CustomFields: { splunkoriginalsource: ['Specific rule'], rulename: 'Generic threshold', urgency: '4-Low' } }]);
  const map = P.suggestMapping(flat.fields, flat.rows);
  assert.equal(map.rule, 'CustomFields.splunkoriginalsource');
  assert.equal(map.urgency, 'CustomFields.urgency');
  assert.equal(map.created, 'created'); assert.equal(map.occurred, 'occurred'); assert.equal(map.time, 'occurred');
});
test('Coverage skips empty email/artifacts and count-like host columns', () => {
  const flat = P.flattenRows([{ id: '1', email: '', SHA256: '', Hosts: '0', 'Source Hostname': '', 'Target Hostname': 'example-host', 'Target User': 'example-user', 'File Name': '-a.exe\n-b.exe' }]);
  const map = P.suggestMapping(flat.fields, flat.rows);
  assert.equal(map.host, 'Target Hostname'); assert.equal(map.user, 'Target User');
  assert.equal(map.filename, 'File Name'); assert.equal(map.hash, ''); assert.equal(map.artifact, 'File Name');
});
test('Candidate selection refuses aggregates and ambiguous equally valid arrays', () => {
  assert.equal(P.selectCandidate(P.parseInput('{"data":[{"id":"rule-A","name":"Rule A","count":26}]}')), -1);
  const record = { id: '1', created: '2026-12-09', occurred: '2026-12-08', name: 'Example case', CustomFields: { riskobject: 'host' } };
  assert.equal(P.selectCandidate(P.parseInput(JSON.stringify({ data: [record] }))), 0);
  assert.equal(P.selectCandidate(P.parseInput(JSON.stringify({ first: [record], second: [record] }))), -1);
});
test('Evidence lists split only complete multiline bullet lists', () => {
  assert.deepEqual(P.splitEvidenceList('-a.exe\n-b.exe'), ['a.exe', 'b.exe']);
  assert.deepEqual(P.splitEvidenceList(['-a.exe\n--b.exe', 'a.exe']), ['a.exe', '-b.exe']);
  assert.deepEqual(P.splitEvidenceList('-a.exe'), ['-a.exe']);
  assert.deepEqual(P.splitEvidenceList('("-")a.exe -b.exe'), ['("-")a.exe -b.exe']);
  assert.deepEqual(P.splitEvidenceList('a.exe\nb.exe'), ['a.exe\nb.exe']);
  assert.deepEqual(P.splitEvidenceList('-C:\\Program Files\\app-one.exe\n-C:\\Temp\\app-two.exe'), ['C:\\Program Files\\app-one.exe', 'C:\\Temp\\app-two.exe']);
});
test('Strict RFC-style export timestamps support UTC without guessing date order', () => {
  assert.equal(P.parseTime('Wed, 09 Dec 2026 19:04:45 UTC'), Date.UTC(2026, 11, 9, 19, 4, 45));
  assert.equal(P.parseTime('Wed, 09 Dec 2026 12:04:45 -0700'), Date.UTC(2026, 11, 9, 19, 4, 45));
  assert.equal(P.parseTime('Tue, 09 Dec 2026 19:04:45 UTC'), null);
  assert.equal(P.parseTime('Wed, 31 Feb 2026 19:04:45 UTC'), null);
});

async function asyncTest(name, fn) {
  try { await fn(); passed++; process.stdout.write('PASS ' + name + '\n'); }
  catch (e) { process.stderr.write('FAIL ' + name + '\n'); throw e; }
}
(async function () {
  const raw = 'ID,Rule\n1,Specific rule\n2,Specific rule';
  await asyncTest('Raw CSV, JSON and TSV remain unmodified text', async () => {
    for (const value of [raw, '{"data":[]}', 'ID\tRule\n1\tExample', 'ID\n1\n2']) {
      assert.deepEqual(await P.decodeInput(value), { text: value, encoding: 'plain' });
    }
  });
  await asyncTest('Base64 UTF-8 decodes with whitespace and optional padding', async () => {
    const encoded = Buffer.from(raw).toString('base64');
    assert.deepEqual(await P.decodeInput(encoded), { text: raw, encoding: 'base64' });
    assert.equal((await P.decodeInput(encoded.replace(/.{1,8}/g, '$&\n'))).text, raw);
    assert.equal((await P.decodeInput(encoded.replace(/=+$/, ''))).text, raw);
    assert.equal((await P.decodeInput('W10=')).text, '[]');
  });
  await asyncTest('Native gzip and gzip-base64 decode exactly', async () => {
    const zipped = zlib.gzipSync(Buffer.from(raw));
    assert.deepEqual(await P.decodeInput(zipped), { text: raw, encoding: 'gzip' });
    assert.deepEqual(await P.decodeInput(zipped.toString('base64')), { text: raw, encoding: 'gzip+base64' });
    assert.deepEqual(await P.decodeInput(new TextEncoder().encode(zipped.toString('base64'))), { text: raw, encoding: 'gzip+base64' });
    assert.deepEqual(await P.decodeInput(new TextEncoder().encode(raw)), { text: raw, encoding: 'utf8' });
  });
  await asyncTest('Malformed base64, invalid UTF-8 and truncated gzip fail explicitly', async () => {
    await assert.rejects(P.decodeInput('H4sI*not-valid'), /Invalid base64/);
    await assert.rejects(P.decodeInput('Zh=='), /padding bits/);
    await assert.rejects(P.decodeInput('YQ='), /padding/);
    await assert.rejects(P.decodeInput(new Uint8Array([0xff, 0xfe, 0x00])), /UTF-8/);
    const truncated = zlib.gzipSync(raw).subarray(0, 12);
    await assert.rejects(P.decodeInput(truncated), /Gzip decompression failed/);
  });
  await asyncTest('Encoded case arrays preserve reported totals, exact IDs and source strings', async () => {
    const rows = [{
      id: 'example-001',
      name: 'Example detection',
      created: '2030-01-01T10:00:00Z',
      occurred: '2030-01-01T09:00:00Z',
      CustomFields: { commandline: 'cmd.exe /c "C:\\Example\\Case file.exe"', rawJSON: '{"unfinished":' }
    }];
    const packed = zlib.gzipSync(JSON.stringify(rows)).toString('base64');
    for (const key of ['data', 'incidents']) {
      const input = JSON.stringify({ total: key === 'data' ? 5 : '5', [key]: packed.replace(/.{1,12}/g, '$&\n') });
      const decoded = await P.decodeInput(input);
      assert.equal(decoded.encoding, 'plain');
      const parsed = await P.parseDecodedInput(decoded);
      assert.equal(parsed.format, 'json');
      assert.equal(P.selectCandidate(parsed), 0);
      assert.equal(parsed.candidates[0].path, '$.' + key);
      assert.equal(parsed.candidates[0].total, 5);
      assert.deepEqual(parsed.candidates[0].rows, rows);
    }
    const original = { total: 5, data: packed, metadata: { source: 'example' }, ['__proto__']: { example: true } };
    const decoder = createDecoder();
    const expanded = await decoder.decodeEnvelope(original);
    assert.deepEqual(expanded.data, rows);
    assert.equal(original.data, packed);
    assert.strictEqual(expanded.metadata, original.metadata);
    assert.strictEqual(Object.getPrototypeOf(expanded), Object.prototype);
    assert.strictEqual(expanded.__proto__, original.__proto__);
    assert.strictEqual(await decoder.decodeEnvelope(expanded), expanded);
    const singleton = { ...rows[0], data: 'H4sI*source-field' };
    assert.strictEqual(await decoder.decodeEnvelope(singleton), singleton);
    assert.deepEqual((await P.parseDecodedInput({ text: JSON.stringify(singleton) })).candidates[0].rows, [singleton]);
  });
  await asyncTest('Packed envelope rejects malformed content without exposing it', async () => {
    const parseRows = async data => P.parseDecodedInput(await P.decodeInput(JSON.stringify({ total: 1, data })));
    const pack = text => zlib.gzipSync(text).toString('base64');
    await assert.rejects(parseRows('H4sI*not-valid'), /Invalid base64/);
    await assert.rejects(parseRows(pack('[invalid example content')), {
      message: 'The encoded case rows are not valid JSON. Copy the complete response body.'
    });
    await assert.rejects(parseRows(pack('[{"id":"example-001"},null]')), /must be a JSON array of objects/);
    await assert.rejects(P.parseDecodedInput({ text: JSON.stringify({ log: { entries: [] }, data: 'H4sI*not-valid' }) }), /HAR/);
  });
  await asyncTest('Shared gzip decoder enforces its byte budget and cancels on abort', async () => {
    const zipped = zlib.gzipSync('x'.repeat(1024));
    const limited = createDecoder({ maxBytes: 128 });
    await assert.rejects(limited.decodeEnvelope({ total: 1, data: zipped.toString('base64') }), { code: 'INPUT_SIZE_LIMIT' });
    const controller = new AbortController();
    const decoding = P.decodeInput(zipped, { signal: controller.signal });
    controller.abort();
    await assert.rejects(decoding, { name: 'AbortError' });
  });
  await asyncTest('40 MB decoded bound stops compressed expansion and raw oversized text', async () => {
    const oversized = 'x'.repeat(40000001);
    await assert.rejects(P.decodeInput('{' + oversized + '}'), /40 MB/);
    await assert.rejects(P.decodeInput(zlib.gzipSync(oversized)), /40 MB/);
    await assert.rejects(P.decodeInput('é'.repeat(20000001)), /40 MB/);
  });
  for (const sampleName of ['sample_1.json', 'sample_2.json']) {
    const samplePath = path.join(samplesDir, sampleName);
    if (!fs.existsSync(samplePath)) continue;
    await asyncTest('Supplied ' + sampleName + ' selects and maps verified case schema', async () => {
      const text = fs.readFileSync(samplePath, 'utf8');
      const decoded = await P.decodeInput(text), parsed = P.parseInput(decoded.text), index = P.selectCandidate(parsed);
      assert.equal(index, 0);
      const candidate = parsed.candidates[index], flat = P.flattenRows(candidate.rows), mapping = P.suggestMapping(flat.fields, flat.rows), built = P.buildCases(flat.rows, mapping);
      const json = sampleName === 'sample_2.json';
      assert.equal(built.cases.length, json ? 50 : 12);
      assert.equal(candidate.total, json ? 117 : null);
      assert.equal(mapping.created, 'created'); assert.equal(mapping.occurred, 'occurred'); assert.equal(mapping.time, 'occurred');
      assert.equal(mapping.rule, json ? 'CustomFields.splunkoriginalsource' : 'Splunk Original Source');
      assert.equal(mapping.urgency, json ? 'CustomFields.urgency' : 'Urgency');
      assert.equal(mapping.host, json ? 'CustomFields.targethostname' : 'Target Hostname');
      assert.equal(mapping.user, json ? 'CustomFields.targetuser' : 'Target User');
      assert.equal(mapping.filename, json ? 'CustomFields.filename' : 'File Name');
      assert.equal(mapping.hash, '');
      assert.ok(built.cases.every(c => P.parseTime(c.fields[mapping.created]) !== null));
      assert.ok(built.cases.every(c => P.parseTime(c.fields[mapping.occurred]) !== null));
      assert.ok(built.cases.every(c => c.fields[mapping.created] !== c.fields[mapping.occurred]));
      if (json) {
        for (const c of built.cases) c.fields['@File names'] = P.splitEvidenceList(c.fields[mapping.filename]);
        const groups = P.groupCases(built.cases, ['@File names']);
        assert.equal(groups.groups.length, 10);
        assert.equal(groups.groups.filter(g => g.count === 15).length, 4);
        assert.equal(groups.unmatched.length, 33);
      }
      const encodedName = json ? 'Pasted text (2).txt' : 'Pasted text.txt';
      const encodedPath = path.join(samplesDir, 'raw', encodedName);
      if (fs.existsSync(encodedPath)) {
        const original = await P.decodeInput(fs.readFileSync(encodedPath, 'utf8'));
        assert.equal(original.encoding, 'gzip+base64');
        assert.equal(original.text, text);
      }
    });
  }
  process.stdout.write('Completed ' + passed + ' engine checks.\n');
})().catch(error => { process.stderr.write(String(error.stack || error) + '\n'); process.exitCode = 1; });
