'use strict';
const assert = require('node:assert/strict');
const { compare } = require('../js/pivot_history.js');

const signal = (kind, value, source = kind) => ({ kind, value, source });
const incident = (id, time, ...signals) => ({ id, time, signals });
let checks = 0;
function check(name, fn) { fn(); checks++; console.log('PASS ' + name); }

check('history keeps only verified earlier unique cases and uses the last duplicate', () => {
  const file = signal('file', 'sample.ps1');
  const current = incident('100', 100, file);
  const noEvidence = incident('other', 80, signal('file', 'other.ps1'));
  const match = incident('prior', 40, file);
  const result = compare(current, [
    incident(100, 50, file), incident('same-time', 100, file), incident('later', 101, file),
    incident('missing-time', null, file), incident('invalid-time', '50', file), noEvidence,
    incident('prior', 10), match,
  ]);
  const { matches, ...counts } = result;
  assert.deepEqual(counts, { compared: 2, later: 2, unknownTime: 2, withoutEvidence: 1 });
  assert.equal(matches.length, 1);
  assert.equal(matches[0].case, match);
});

check('a missing anchor time leaves chronology unverified', () => {
  const file = signal('file', 'sample.ps1');
  const current = incident('latest', null, file);
  const result = compare(current, [incident('known', 0, file), incident('missing-time', null, file), incident('latest', 10, file)]);
  assert.deepEqual(result, { matches: [], compared: 0, later: 0, unknownTime: 2, withoutEvidence: 0 });
});

check('evidence matches exact type and value with optional case folding and original provenance', () => {
  const current = incident('latest', 100,
    signal('user', ' LAB\\Service$ ', 'CurrentUser'),
    signal('host', 'test.lab', 'CurrentHost'),
    signal('file', 'sample.ps1', 'CurrentFile'));
  const prior = incident('prior', 50,
    signal('user', 'lab\\service$', 'PriorAccount'),
    signal('host', 'test', 'PriorMachine'),
    signal('command', 'sample.ps1', 'PriorCommand'));
  const similar = incident('similar', 25, signal('user', 'LAB\\Service', 'SimilarAccount'));
  assert.equal(compare(current, [prior, similar]).withoutEvidence, 2);
  const { matches } = compare(current, [prior, similar], { ignoreCase: true });
  assert.deepEqual(matches[0].evidence, [{ kind: 'user', value: ' LAB\\Service$ ', source: 'CurrentUser', priorSource: 'PriorAccount' }]);
  assert.deepEqual(matches.map(match => match.case.id), ['prior']);
});

check('generic risk, status, and severity supply no match while specific detections count', () => {
  const generic = [
    signal('title', 'RBA / Risk-Score Threshold reached'), signal('status', 'Investigating'),
    signal('severity', 'Critical'), signal('title', 'Low'), signal('rule', 'Risk threshold'),
  ];
  const specific = [signal('rule', 'Unexpected service account task'), signal('title', 'Suspicious scheduled task')];
  const current = incident('latest', 90, ...generic, ...specific);
  const { matches, withoutEvidence } = compare(current, [
    incident('generic', 60, ...generic), incident('same-rule', 50, specific[0]), incident('same-title', 45, specific[1]),
  ]);
  assert.equal(withoutEvidence, 1);
  assert.deepEqual(matches.map(match => [match.case.id, match.evidence[0].kind]), [['same-rule', 'rule'], ['same-title', 'title']]);
});

check('specific matches outrank repeat detection names and results have stable ties', () => {
  const file = signal('file', 'sample.ps1');
  const host = signal('host', 'test.lab');
  const rules = Array.from({ length: 20 }, (_, i) => signal('rule', 'Example detection ' + (i + 1)));
  const current = incident('latest', 100, ...rules, file, host, file);
  const { matches } = compare(current, [
    incident('rule-only', 99, ...rules), incident('host-only', 98, host),
    incident('file-z', 40, file, signal('file', file.value, 'OtherFile')),
    incident('file-a', 40, file), incident('file-recent', 50, file),
  ]);
  assert.deepEqual(matches.map(match => match.case.id), ['file-recent', 'file-a', 'file-z', 'host-only', 'rule-only']);
  assert.equal(matches[2].evidence.length, 1);
  assert.equal(matches[2].score, matches[1].score);
  assert.ok(matches[3].score > matches[4].score);
});

console.log('History checks passed: ' + checks);
