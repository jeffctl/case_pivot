'use strict';
const assert = require('node:assert/strict');
const Stats = require('../js/pivot_field_stats.js');
const Core = require('../js/pivot_engine.js');
let passed = 0;
function check(name, fn) { fn(); passed++; console.log('PASS ' + name); }

check('Repeated array members and nested scalar arrays count each case once', () => {
  const result = Stats.summarize([
    { id: '1', fields: { host: ['A', 'A', ['B']] } },
    { id: '2', fields: { host: ['A', 'C'] } }
  ], ['host'])[0];
  assert.equal(result.populated, 2); assert.equal(result.total, 2); assert.equal(result.distinct, 3);
  assert.deepEqual(result.values[0], { value: 'A', count: 2, caseIds: ['1', '2'] });
});
check('Duplicate IDs use the last row and cannot preserve stale values', () => {
  const result = Stats.summarize([
    { id: '1', fields: { host: 'old' } },
    { id: '1', fields: { host: ['new', 'new'] } },
    { id: '2', fields: { host: 'new' } },
    { id: '2', fields: { host: 'new' } }
  ], ['host'])[0];
  assert.equal(result.total, 2); assert.equal(result.populated, 2); assert.equal(result.distinct, 1);
  assert.deepEqual(result.values[0], { value: 'new', count: 2, caseIds: ['1', '2'] });
});
check('Case folding is opt in, retaining the first raw display value', () => {
  const cases = [{ id: '1', fields: { host: 'DOMAIN\\Host$' } }, { id: '2', fields: { host: 'domain\\host$' } }];
  assert.equal(Stats.summarize(cases, ['host'])[0].distinct, 2);
  const result = Stats.summarize(cases, ['host'], { ignoreCase: true, normalize: Core.normalize })[0];
  assert.deepEqual(result.values[0], { value: 'DOMAIN\\Host$', count: 2, caseIds: ['1', '2'] });
});
check('Zero and false stay valid while empty placeholders and objects are excluded', () => {
  const result = Stats.summarize([
    { id: '1', fields: { value: [0, false, '', 'unknown', 'N/A', null, { nested: 'skip' }] } },
    { id: '2', fields: { value: '-' } },
    { id: '3', fields: {} }
  ], ['value'], { normalize: Core.normalize })[0];
  assert.equal(result.populated, 1); assert.equal(result.total, 3);
  assert.deepEqual(result.values.map(v => v.value), ['0', 'false']);
});
check('Exact punctuation and dollar suffixes remain separate', () => {
  const result = Stats.summarize([
    { id: '1', fields: { value: ['host', 'host$', 'DOMAIN\\host', 'host.example'] } }
  ], ['value'])[0];
  assert.equal(result.distinct, 4); assert.equal(result.populated, 1);
});
check('Missing fields remain visible with zero coverage and input is unchanged', () => {
  const cases = [{ id: '1', fields: { field: ['a', 'a'] } }];
  const before = JSON.stringify(cases);
  const result = Stats.summarize(cases, ['missing', 'field', 'field']);
  assert.deepEqual(result[0], { field: 'missing', populated: 0, total: 1, distinct: 0, values: [] });
  assert.equal(result.length, 2); assert.equal(JSON.stringify(cases), before);
});
console.log('Completed ' + passed + ' field-statistics checks.');
