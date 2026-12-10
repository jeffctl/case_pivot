'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const P = require('../js/pivot_engine.js');
const E = require('../js/pivot_evidence.js');
let checks = 0;
function check(name, fn) { fn(); checks++; console.log('PASS ' + name); }
function getSource(row, source) {
  if (Object.hasOwn(row, source)) return row[source];
  const match = /^(.*)\[(\d+)\]$/.exec(source);
  return match && Array.isArray(row[match[1]]) ? row[match[1]][Number(match[2])] : undefined;
}
function verifySpans(row, result) {
  for (const ref of result.references) {
    const source = getSource(row, ref.source);
    assert.equal(typeof source, 'string');
    assert.equal(source.slice(ref.start, ref.end), ref.value);
    assert.equal(ref.kind, 'command-reference');
    assert.ok(ref.excerpt.includes(ref.value));
  }
}
function command(text, extra = {}) {
  const row = { cmd: text, ...extra };
  const out = E.extract(row, { filename: 'filename', commandline: 'cmd' }, P);
  verifySpans(row, out);
  return out;
}

const samplesDir = path.join(__dirname, '..', '.local_samples');
const capturePath = path.join(samplesDir, 'current_capture_decoded.json');
if (fs.existsSync(capturePath)) {
  check('actual 14-case capture keeps clean reported names and recovers original XLL references', () => {
    const expectationsPath = path.join(samplesDir, 'evidence_expectations.json');
    const expected = JSON.parse(fs.readFileSync(expectationsPath, 'utf8'));
    const capture = JSON.parse(fs.readFileSync(capturePath, 'utf8'));
    assert.equal(capture.data.length, 14);
    const flat = P.flattenRows(capture.data), mapping = P.suggestMapping(flat.fields, flat.rows);
    const before = JSON.stringify(flat.rows);
    const replayedIds = new Set();
    for (const row of flat.rows) {
      const out = E.extract(row, mapping, P);
      verifySpans(row, out);
      const id = String(row.id);
      if (!expected.caseIds.includes(id)) continue;
      replayedIds.add(id);
      assert.deepEqual(out.names, expected.names);
      assert.deepEqual(out.reported.map(v => v.value), expected.reported);
      assert.deepEqual([...new Set(out.references.map(v => v.value))], expected.references);
      assert.ok(out.references.every(v => v.source === 'CustomFields.threatdescription'));
      for (const invalid of expected.excluded) assert.ok(out.excluded.some(v => v.value === invalid));
      assert.equal(out.recovered, true);
    }
    assert.equal(replayedIds.size, 2);
    assert.equal(JSON.stringify(flat.rows), before);
  });
} else {
  console.log('SKIP capture evidence replay (capture file unavailable)');
}

check('valid reported names retain punctuation, spaces and extensionless names', () => {
  const names = ["O'Brien.exe", '$file.dll', 'report & log.pdf', 'setup (1).exe', 'data{v1}.dll', 'cache;1.exe', 'ExampleApp-Worker', 'Password'];
  const out = command('powershell.exe -File "extra.ps1"', { filename: names });
  assert.deepEqual(out.names, names);
  assert.equal(out.references.length, 0);
  assert.equal(out.excluded.length, 0);
});

check('malformed filename strings remain excluded whole without salvage', () => {
  const bad = ["Addins'", "module.xll') } catch {", '("-"),something', 'File path unable to be parsed. Please investigate.', 'a.exe; evil.exe', 'a.exe -arg', 'C:\\folder\\file.exe', 'one\ntwo', 'bad\u0000.exe'];
  const out = E.extract({ filename: bad }, { filename: 'filename' }, P);
  assert.deepEqual(out.names, []);
  assert.equal(out.excluded.length, bad.length);
  assert.deepEqual(out.excluded.map(v => v.value), bad);
});

check('quoted whole paths and basenames preserve spaces', () => {
  const out = command('cmd.exe /c "C:\\Folder\\Some Tool.exe" "Another Tool.dll" "C:\\Folder\\Tool (x86).exe"');
  assert.deepEqual(out.names, ['Some Tool.exe', 'Another Tool.dll', 'Tool (x86).exe']);
  assert.ok(!out.names.includes('Tool.exe'));
});

check('leading executables are omitted for quoted, unquoted and call-operator commands', () => {
  for (const text of ['"C:\\Program Files\\PowerShell\\powershell.exe" -File "task.ps1"', 'C:\\Program Files\\PowerShell\\powershell.exe -File "task.ps1"', '& "powershell.exe" -File "task.ps1"', '-C:\\Program Files\\PowerShell\\powershell.exe -File "task.ps1"']) {
    assert.deepEqual(command(text).names, ['task.ps1']);
  }
});

check('suffixes, directory continuations and variable identifiers are not partial filenames', () => {
  const out = command(String.raw`cmd.exe /c "C:\X\bad.exe.bak" "C:\X\bad.exe1" "C:\X\dir.exe\child" $variable.exe "C:\X\bad?name.exe" "C:\X\O'Brien.exe" "C:\X\ok.xll"`);
  assert.deepEqual(out.names, ['ok.xll']);
});

check('escaped quotes and unexpanded variables yield only literal basenames', () => {
  const out = command(String.raw`powershell.exe -Command "$xl.RegisterXLL(\"$base\North\plugins\north.xll\"); $xl.RegisterXLL('$base\South\plugins\south.xll')"`);
  assert.deepEqual(out.names, ['north.xll', 'south.xll']);
});

check('longer extension alternatives are not lost to prefix matching', () => {
  const out = command('cmd.exe /c "script.jse" "script.js" "add.xll" "plan.xlsm"');
  assert.deepEqual(out.names, ['script.jse', 'script.js', 'add.xll', 'plan.xlsm']);
});

check('recovery scans labelled command sections only and preserves multiline offsets', () => {
  const text = 'Process Path: C:\\Windows\\powershell.exe\nParent Command Line: parent.exe -File ignored.ps1\nProcess Command Line: powershell.exe -Command "\n$base=\'C:\\Data\'\nRun(\'C:\\Data\\needed.xll\')\n"\nFile Hash: deadbeef\nNarrative: ignored2.exe';
  const row = { 'CustomFields.threatdescription': text, 'CustomFields.tachyonsummary': 'bogus.exe' };
  const out = E.extract(row, {}, P);
  assert.deepEqual(out.names, ['needed.xll']);
  verifySpans(row, out);
  assert.equal(out.references[0].section, 'Process Command Line');
});

check('scalar-array aliases are preferred while original field text stays intact', () => {
  const stub = Object.assign({}, P, { parsedFieldFor: f => '@JSON[' + JSON.stringify(f) + ']' });
  const row = { filename: '["alpha.exe","beta.dll"]', '@JSON["filename"]': ['alpha.exe', 'beta.dll'] };
  const out = E.extract(row, { filename: 'filename' }, stub);
  assert.deepEqual(out.names, ['alpha.exe', 'beta.dll']);
  assert.ok(out.reported.every(v => v.source === '@JSON["filename"]'));
  assert.equal(row.filename, '["alpha.exe","beta.dll"]');
});

check('mapped command arrays preserve per-item offsets and summaries are excluded', () => {
  const row = { cmd: ['cmd.exe /c one.exe', 'cmd.exe /c two.dll'] };
  const out = E.extract(row, { commandline: 'cmd' }, P);
  assert.deepEqual(out.names, ['one.exe', 'two.dll']);
  verifySpans(row, out);
  assert.deepEqual(E.extract({ 'CustomFields.tachyonsummary': 'cmd.exe /c bogus.exe' }, { commandline: 'CustomFields.tachyonsummary' }, P).names, []);
});

check('accepted reported names are not duplicated as recovered references', () => {
  const out = command('cmd.exe /c "sample-runtime.exe" "needed.xll"', { filename: ['sample-runtime.exe', "Addins'"] });
  assert.deepEqual(out.names, ['sample-runtime.exe', 'needed.xll']);
  assert.deepEqual(out.references.map(v => v.value), ['needed.xll']);
});

check('source and token bounds are explicit and do not return partial long names', () => {
  const out = command('cmd.exe /c ' + 'a'.repeat(524289) + '.exe');
  assert.equal(out.references.length, 0);
  assert.ok(out.excluded.some(v => /exceeds 524288/.test(v.reason)));
  assert.deepEqual(command('cmd.exe /c "' + 'a'.repeat(600) + '.exe"').names, []);
  const dense = command('cmd.exe /c "' + 'a.exe.'.repeat(8000) + 'bak"');
  assert.deepEqual(dense.names, []);
});

check('similar commands share literal anchors across launcher paths and service accounts', () => {
  const commandA = String.raw`& "C:\Tools A\PowerShell.exe" -NoProfile -File "C:\Users\svc_first\Collect.ps1" -Owner "LAB\svc_first$"`;
  const commandB = String.raw`& "D:\Tools B\PowerShell.exe" -NoProfile -File "D:\Users\svc_second\Collect.ps1" -Owner "LAB\svc_second$"`;
  const rowA = { cmd: commandA, filename: 'reported.exe', host: 'test-1.lab', user: 'LAB\\svc_first$' };
  const rowB = { cmd: commandB, host: 'test-2.lab', user: 'LAB\\svc_second$' };
  const mapping = { commandline: 'cmd', filename: 'filename' };
  const [first] = E.commandMatches(rowA, mapping, P);
  const [second] = E.commandMatches(rowB, mapping, P);
  assert.equal(first.kind, 'anchors');
  assert.equal(first.value, '& PowerShell.exe -NoProfile -File … Collect.ps1');
  assert.equal(second.value, first.value);
  assert.equal(first.text, commandA);
  assert.equal(second.text, commandB);
  assert.equal(rowA.user, 'LAB\\svc_first$');
  assert.deepEqual(E.extract(rowA, mapping, P).names, ['reported.exe'], 'file recovery still stops at valid reported names');
});

check('leading flags and literal filename case stay distinct in command anchors', () => {
  const texts = [
    'runner.exe -Prepare -File "C:\\One\\Task.ps1"',
    'runner.exe -Run -File "C:\\One\\Task.ps1"',
    'runner.exe -Run -File "C:\\One\\task.ps1"',
    'runner.exe -Run -File "C:\\One\\Different.ps1"',
    'runner.exe -Run -Load:"C:\\One\\Task.ps1"',
    'runner.exe -Run -Check:"C:\\One\\Task.ps1"',
  ];
  const matches = E.commandMatches({ cmd: texts }, { commandline: 'cmd' }, P);
  assert.equal(matches.length, texts.length);
  assert.ok(matches.every(match => match.kind === 'anchors'));
  assert.equal(new Set(matches.map(match => match.value)).size, texts.length);
  assert.deepEqual(matches.map(match => match.source), texts.map((_, i) => 'cmd[' + i + ']'));
  assert.ok(matches.every((match, i) => texts[i].slice(match.start, match.end) === match.text));
});

check('option operands vary across accounts without replacing the leading anchor', () => {
  const anchor = cmd => E.commandMatches({ cmd }, { commandline: 'cmd' }, P)[0].value;
  for (const separator of [' ', '=']) {
    const first = anchor('runner.exe --user' + separator + 'svc-first --file Shared.ps1');
    const second = anchor('runner.exe --user' + separator + 'svc-second --file Shared.ps1');
    assert.equal(first, 'runner.exe --user' + (separator === '=' ? '=' : '') + ' … Shared.ps1');
    assert.equal(first, second);
  }
  assert.notEqual(anchor('runner.exe install --file Shared.ps1'), anchor('runner.exe remove --file Shared.ps1'));
  assert.equal(anchor('runner.exe -Command "first; second C:\\A\\Shared.ps1"'), 'runner.exe -Command … Shared.ps1');
});

check('command occurrences remain separate and keep original labeled spans', () => {
  const text = 'Host: test.lab\r\nParent Command Line: parent.exe -run parent.ps1\r\nProcess Command Line: runner.exe -first C:\\A\\One.ps1  \r\nGrandparent Command Line: grand.exe -run grand.ps1\r\nProcess Command Line: runner.exe -second C:\\B\\Two.ps1\r\nParent Process Path: C:\\parent.exe';
  const row = { 'CustomFields.threatdescription': text, 'CustomFields.parentCommandLine': 'parent.exe -bad parent.ps1' };
  const matches = E.commandMatches(row, { commandline: 'CustomFields.parentCommandLine' }, P);
  assert.deepEqual(matches.map(match => match.value), ['runner.exe -first … One.ps1', 'runner.exe -second … Two.ps1']);
  for (const match of matches) {
    assert.equal(match.source, 'CustomFields.threatdescription');
    assert.equal(match.section, 'Process Command Line');
    assert.equal(text.slice(match.start, match.end), match.text);
  }
  assert.deepEqual(E.extract(row, {}, P).names, ['One.ps1', 'Two.ps1']);
  for (const field of ['@Label["Grandparent Process Command Line"]', 'CustomFields.tachyonsummary']) {
    assert.deepEqual(E.commandMatches({ [field]: 'runner.exe -bad fake.ps1' }, { commandline: field }, P), []);
  }
});

check('exact command fallback preserves arguments without merging chained commands', () => {
  const values = [
    'runner.exe status "two  spaces"',
    'runner.exe -Start before.ps1; other.exe -End after.ps1',
    'runner.exe -Run task.ps1 -notes ' + 'a'.repeat(300),
  ];
  assert.deepEqual(E.commandMatches({ cmd: values }, { commandline: 'cmd' }, P).map(match => [match.kind, match.value]),
    values.map(value => ['exact', value]));
  assert.deepEqual(E.commandMatches({ cmd: ['  ', 'unknown', 'not available', 'runner.exe', 'runner.exe ' + 'a'.repeat(16384)] }, { commandline: 'cmd' }, P), []);
});

console.log('Evidence checks passed: ' + checks);
