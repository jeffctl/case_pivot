'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const P = require('../js/pivot_engine.js');
let passed = 0;
function test(name, fn) { fn(); passed++; console.log('PASS ' + name); }

test('Structured object and scalar-array aliases preserve their raw strings', () => {
  const source = { id: '1', payload: '{"name":"A","items":[1,2]}', hash: '["abc","def"]' };
  const flat = P.flattenRows([source]); const row = flat.rows[0];
  assert.equal(row.payload, source.payload); assert.equal(row.hash, source.hash);
  assert.equal(row[P.parsedFieldFor('payload') + '.name'], 'A');
  assert.deepEqual(row[P.parsedFieldFor('payload') + '.items'], [1, 2]);
  assert.deepEqual(row[P.parsedFieldFor('hash')], ['abc', 'def']);
  assert.equal(flat.metadata.decodedValues, 2);
});
test('Named labels bind each type to its own value and preserve original arrays', () => {
  const labels = [{ type: 'first', value: '{"host":"a"}' }, { type: 'second', value: '{"host":"b"}' }];
  const flat = P.flattenRows([{ id: '1', labels }]); const row = flat.rows[0];
  assert.deepEqual(row['labels[].type'], ['first', 'second']);
  assert.deepEqual(row['labels[].value'], labels.map(l => l.value));
  assert.equal(row['@Label["first"]'], labels[0].value);
  const field = P.parsedFieldFor('@Label["first"]') + '.host';
  assert.equal(row[field], 'a');
  assert.equal(row[P.parsedFieldFor('@Label["second"]') + '.host'], 'b');
  assert.equal(flat.metadata.sources[field].labelType, 'first');
  assert.equal(flat.metadata.decodedValues, 2);
  assert.equal(flat.metadata.projectedLabels, 2);
});
test('Duplicate label types aggregate and cannot fabricate object tuples', () => {
  const labels = [{ type: 'event', value: '{"host":"a","ip":"x"}' }, { type: 'event', value: '{"host":"b","ip":"y"}' }];
  const flat = P.flattenRows([{ id: '1', labels }]), row = flat.rows[0];
  assert.deepEqual(row['@Label["event"]'], labels.map(l => l.value));
  const prefix = P.parsedFieldFor('@Label["event"]') + '[]';
  assert.deepEqual(row[prefix + '.host'], ['a', 'b']);
  assert.deepEqual(row[prefix + '.ip'], ['x', 'y']);
  assert.throws(() => P.groupCases(P.buildCases(flat.rows, { id: 'id' }).cases, [prefix + '.host', prefix + '.ip']), /both come from array/);
  assert.equal(flat.metadata.labelNames, 1);
});
test('Duplicate scalar label arrays decode to a combined scalar alias', () => {
  const flat = P.flattenRows([{ id: '1', labels: [{ type: 'ids', value: '["a","b"]' }, { type: 'ids', value: '["b","c"]' }] }]);
  assert.deepEqual(flat.rows[0][P.parsedFieldFor('@Label["ids"]')], ['a', 'b', 'b', 'c']);
  assert.equal(flat.metadata.decodedValues, 2);
});
test('Up to three quoting layers decode and a fourth remains raw', () => {
  let value = { name: 'A' }; const source = { id: '1' };
  for (let i = 1; i <= 4; i++) { value = JSON.stringify(value); source['layer' + i] = value; }
  const flat = P.flattenRows([source]), row = flat.rows[0];
  for (let i = 1; i <= 3; i++) assert.equal(row[P.parsedFieldFor('layer' + i) + '.name'], 'A');
  assert.equal(row.layer4, source.layer4); assert.equal(row[P.parsedFieldFor('layer4') + '.name'], undefined);
  assert.equal(flat.metadata.decodedValues, 3); assert.equal(flat.metadata.skippedJSONValues, 1);
});
test('Nested serialized values retain their intermediate raw representation', () => {
  const source = { id: '1', outer: JSON.stringify({ inner: '["a","b"]' }) };
  const flat = P.flattenRows([source]), row = flat.rows[0], inner = P.parsedFieldFor('outer') + '.inner';
  assert.equal(row[inner], '["a","b"]');
  assert.deepEqual(row[P.parsedFieldFor(inner)], ['a', 'b']);
  assert.equal(flat.metadata.decodedValues, 1); assert.equal(flat.metadata.nestedDecodedValues, 1);
});
test('Malformed and primitive JSON strings are never repaired or substituted', () => {
  const source = { id: '1', malformed: "['bad']", primitive: '"plain text"', command: "example.xll') } catch {" };
  const flat = P.flattenRows([source]);
  for (const field of ['malformed', 'primitive', 'command']) assert.equal(flat.rows[0][field], source[field]);
  assert.equal(flat.metadata.decodedValues, 0); assert.equal(flat.metadata.invalidJSONValues, 1);
});
test('Source keys resembling reserved namespaces are escaped without collisions', () => {
  const reserved = '@JSON["payload"]';
  const flat = P.flattenRows([{ id: '1', payload: '["decoded"]', [reserved]: 'literal' }]);
  assert.equal(flat.rows[0]['[' + JSON.stringify(reserved) + ']'], 'literal');
  assert.deepEqual(flat.rows[0][P.parsedFieldFor('payload')], ['decoded']);
});
test('Decoded prototype keys cannot pollute objects and raw data remains available', () => {
  const raw = '{"__proto__":{"polluted":true},"safe":1}';
  const flat = P.flattenRows([{ id: '1', payload: raw }]);
  assert.equal(flat.rows[0].payload, raw); assert.equal({}.polluted, undefined);
  assert.equal(flat.rows[0][P.parsedFieldFor('payload') + '.safe'], 1);
  assert.ok(!flat.fields.some(f => f.includes('polluted')));
});
test('Original array provenance is retained through quoted JSON namespace paths', () => {
  const flat = P.flattenRows([{ id: '1', events: [{ host: 'a', payload: '{"ip":"x"}' }, { host: 'b', payload: '{"ip":"y"}' }] }]);
  const cases = P.buildCases(flat.rows, { id: 'id' }).cases;
  assert.throws(() => P.groupCases(cases, ['events[].host', P.parsedFieldFor('events[].payload') + '.ip']), /both come from array/);
});
test('Size, depth and field limits leave originals intact without partial aliases', () => {
  const tooLong = JSON.stringify(['x'.repeat(2000001)]);
  let deep = { leaf: 'x' }; for (let i = 0; i < 26; i++) deep = { next: deep };
  const wide = {}; for (let i = 0; i < 5001; i++) wide['k' + i] = i;
  for (const value of [tooLong, JSON.stringify(deep), JSON.stringify(wide)]) {
    const flat = P.flattenRows([{ id: '1', payload: value }]);
    assert.equal(flat.rows[0].payload, value);
    assert.ok(!flat.fields.some(f => f.startsWith('@JSON[')));
    assert.equal(flat.metadata.skippedJSONValues, 1);
  }
});
test('Legacy rawJSON object children remain available without overwriting the string', () => {
  const raw = '{"process":{"name":"example.exe"}}';
  const row = P.flattenRows([{ id: '1', rawJSON: raw }]).rows[0];
  assert.equal(row.rawJSON, raw); assert.equal(row['rawJSON.process.name'], 'example.exe');
  assert.equal(row[P.parsedFieldFor('rawJSON') + '.process.name'], 'example.exe');
});

const capturePath = path.join(__dirname, '..', '.local_samples', 'current_capture_decoded.json');
if (fs.existsSync(capturePath)) test('Supplied 14-case capture decodes labels and hashes while preserving source fields', () => {
  const source = JSON.parse(fs.readFileSync(capturePath, 'utf8')).data;
  const before = JSON.stringify(source), flat = P.flattenRows(source);
  assert.equal(flat.rows.length, 14); assert.equal(JSON.stringify(source), before);
  assert.equal(flat.metadata.decodedValues, 278);
  assert.equal(flat.metadata.nestedDecodedValues, 4);
  assert.equal(flat.metadata.invalidJSONValues, 14);
  assert.equal(flat.metadata.skippedJSONValues, 0);
  let parsedLabelCount = 0, invalidLabelCount = 0, hashRows = 0;
  source.forEach((original, index) => {
    const row = flat.rows[index];
    for (const field of ['id', 'created', 'occurred']) assert.equal(row[field], original[field]);
    for (const field of ['filename', 'filepath', 'commandline', 'threatdescription', 'filehash']) {
      if (original.CustomFields && Object.prototype.hasOwnProperty.call(original.CustomFields, field)) assert.equal(row['CustomFields.' + field], original.CustomFields[field]);
    }
    for (const label of original.labels || []) {
      if (typeof label.value !== 'string') continue;
      try {
        const decoded = JSON.parse(label.value);
        if (decoded && typeof decoded === 'object') parsedLabelCount++;
      } catch {
        if (/^\s*[\[{]/.test(label.value)) { invalidLabelCount++; assert.equal(row['@Label[' + JSON.stringify(label.type) + ']'], label.value); }
      }
    }
    if (original.CustomFields?.filehash) {
      hashRows++;
      assert.deepEqual(row[P.parsedFieldFor('CustomFields.filehash')], JSON.parse(original.CustomFields.filehash));
    }
  });
  assert.equal(parsedLabelCount, 262); assert.equal(invalidLabelCount, 14); assert.equal(hashRows, 1);
});
console.log('Completed ' + passed + ' embedded-JSON checks.');
