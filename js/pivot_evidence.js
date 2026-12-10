(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PivotEvidence = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var own = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };
  var MAX_SOURCE = 524288, MAX_SOURCES = 64, MAX_SECTIONS = 500, MAX_REFERENCES = 1000;
  var MAX_COMMAND_LENGTH = 16384, MAX_COMMAND_MATCHES = 100, MAX_ANCHOR_TAIL = 256;
  var EXTENSIONS = 'dylib|psm1|psd1|docm|xlsm|pptm|exe|dll|xll|sys|ps1|bat|cmd|vbs|vbe|jse|wsf|wsh|hta|msi|msp|scr|com|cpl|ocx|jar|elf|app|deb|rpm|pkg|lnk|js|py|sh|so';
  var LABELS = 'Tactic|Technique|Host|User|Severity|Grandparent File Path|Grandparent Process Path|Grandparent (?:Process )?Command Line|Parent File Path|Parent Process Path|Parent (?:Process )?Command Line|Process Path|Process Command Line|File Hash|For additional details, visit CrowdStrike URL';

  function invalidFilename(value) {
    if (!value || !value.trim()) return 'Empty filename';
    if (value.length > 512) return 'Filename exceeds 512 characters';
    if (/unable to (?:be )?pars|please investigate|no (?:file ?name|file path) (?:available|found)|not (?:available|parsed)/i.test(value)) return 'Diagnostic text, not a filename';
    if (/^\(["']-+["']\)/.test(value) || /^\s*[\[{]/.test(value)) return 'Malformed list value';
    if (/[\x00-\x1f\x7f]/.test(value)) return 'Control characters or multiple lines';
    if (/[\\/]/.test(value)) return 'Path value, not a filename';
    if (/^["']|["']$/.test(value)) return 'Unresolved quote around filename';
    if (/\b(?:catch|finally|function|try)\s*[{(]/i.test(value) || /\.[a-z0-9]{1,8}["']?\s*[;|&]\s*\S/i.test(value)) return 'Command tail in filename';
    if (/\.[a-z0-9]{1,8}\s+-{1,2}[a-z]/i.test(value)) return 'Command arguments in filename';
    if (/^(?:null|undefined|unknown|n\/a|none|-|\(none\)|\(null\))$/i.test(value)) return 'Placeholder, not a filename';
    if (!/\.[a-z0-9]{1,12}$/i.test(value) && !/^[A-Za-z0-9_\u0080-\uffff .@()+-]+$/.test(value)) return 'Unsupported filename syntax';
    return '';
  }

  function invalidReference(value) {
    return invalidFilename(value) || (/["'{};|&<>`$:=?*]/.test(value) ? 'Ambiguous command token' : '');
  }

  function readField(row, field, core) {
    if (!field) return { field: '', value: undefined };
    if (core && typeof core.parsedFieldFor === 'function') {
      var alias = core.parsedFieldFor(field);
      if (typeof alias === 'string' && own(row, alias) && Array.isArray(row[alias]) && row[alias].every(function (v) { return v === null || typeof v !== 'object'; })) {
        return { field: alias, value: row[alias] };
      }
    }
    return { field: field, value: row[field] };
  }

  function fallbackList(value) {
    if (Array.isArray(value)) return value.reduce(function (a, v) { return a.concat(fallbackList(v)); }, []);
    if (value === null || value === undefined || typeof value === 'object') return [];
    var s = String(value).trim();
    if (!s) return [];
    var lines = s.split(/\r?\n/).map(function (v) { return v.trim(); }).filter(Boolean);
    return lines.length > 1 && lines.every(function (v) { return v[0] === '-' && v.length > 1; }) ? lines.map(function (v) { return v.slice(1).trim(); }) : [s];
  }

  function sourcesFrom(field, value) {
    if (typeof value === 'string') return [{ source: field, text: value }];
    if (Array.isArray(value)) return value.map(function (v, i) { return { source: field + '[' + i + ']', text: v }; }).filter(function (v) { return typeof v.text === 'string'; });
    return [];
  }

  function firstToken(text, start, end) {
    var i = start;
    while (i < end && /\s/.test(text[i])) i++;
    if ((text[i] === '&' || text[i] === '.') && /\s/.test(text[i + 1] || '')) {
      i++;
      while (i < end && /\s/.test(text[i])) i++;
    }
    var tokenStart = i, quote = text[i];
    if (quote === '"' || quote === "'") {
      i++;
      while (i < end) {
        if (text[i] === quote && text[i - 1] !== '\\' && text[i - 1] !== '`') return { start: tokenStart, end: i + 1 };
        i++;
      }
      return { start: tokenStart, end: end };
    }
    if (/^-?(?:[A-Za-z]:[\\/]|\\\\|\\Device\\|\/)/i.test(text.slice(i, i + 12))) {
      var pathEnd = new RegExp('\\.(?:' + EXTENSIONS + ')', 'gi'), candidate;
      var prefix = text.slice(i, Math.min(end, i + 4096));
      while ((candidate = pathEnd.exec(prefix))) {
        if (rightBoundary(prefix, pathEnd.lastIndex, prefix.length)) return { start: tokenStart, end: i + pathEnd.lastIndex };
      }
    }
    while (i < end && !/[\s;|&<>]/.test(text[i])) i++;
    return { start: tokenStart, end: i };
  }

  function rightBoundary(text, end, limit) {
    if (end >= limit) return true;
    var next = text[end];
    if (/[\s"'(){}\[\],;|&<>]/.test(next)) return true;
    if (next === '\\' || next === '`') {
      var j = end;
      while (j < limit && text[j] === next && j - end < 4) j++;
      return text[j] === '"' || text[j] === "'";
    }
    return false;
  }

  function balancedParens(value) {
    var depth = 0;
    for (var i = 0; i < value.length; i++) {
      if (value[i] === '(') depth++;
      if (value[i] === ')' && --depth < 0) return false;
    }
    return depth === 0;
  }

  function filenameSpan(text, dot, end, limitStart) {
    var i = dot - 1, floor = Math.max(limitStart, dot - 512);
    while (i >= floor && !/[\\/"'\r\n;|&<>:=,{}\[\]]/.test(text[i])) i--;
    if (i < floor && floor > limitStart) return null;
    var strong = i >= limitStart && /[\\/"']/.test(text[i]);
    if (strong && /["']/.test(text[i]) && i > limitStart && /[A-Za-z0-9_]/.test(text[i - 1])) return null;
    if (strong && text[i] === '/' && (i === limitStart || /\s/.test(text[i - 1])) && /\s/.test(text.slice(i + 1, dot))) strong = false;
    var start = i + 1;
    if (!strong) {
      start = dot;
      while (start > floor && /[A-Za-z0-9_@.+~#%!-]/.test(text[start - 1])) start--;
      if (start === floor && floor > limitStart) return null;
      if (start > limitStart && /[A-Za-z0-9_$?*]/.test(text[start - 1])) return null;
    }
    var name = text.slice(start, end);
    if (!name || start >= dot || name !== name.trim() || invalidReference(name) || !balancedParens(name)) return null;
    if (!/[A-Za-z0-9_\u0080-\uffff]/.test(text.slice(start, dot))) return null;
    return { value: name, start: start, end: end };
  }

  function commandSections(text) {
    var regex = new RegExp('(?:^|\\n)[ \\t]*(' + LABELS + '):[ \\t]*', 'gi');
    var labels = [], match;
    while ((match = regex.exec(text))) labels.push({ label: match[1], valueStart: regex.lastIndex, labelStart: match.index });
    var sections = [];
    labels.forEach(function (entry, index) {
      if (entry.label.toLowerCase() === 'process command line') sections.push({ section: 'Process Command Line', start: entry.valueStart, end: index + 1 < labels.length ? labels[index + 1].labelStart : text.length });
    });
    return sections;
  }

  function visitCommands(row, commandField, core, visit, onLimit) {
    var sources = [], sourceSeen = new Set();
    function addSource(item, labelled) {
      if (sourceSeen.has(item.source)) return;
      sourceSeen.add(item.source);
      if (sources.length >= MAX_SOURCES) {
        if (onLimit) onLimit('', item.source, 'Evidence not scanned: source limit reached');
        return;
      }
      item.labelled = labelled; sources.push(item);
    }
    Object.keys(row).filter(function (key) { return /(?:^|\.)threatdescription$/i.test(key); }).forEach(function (key) {
      var parsed = readField(row, key, core);
      sourcesFrom(parsed.field, parsed.value).forEach(function (item) { addSource(item, true); });
    });
    if (commandField && !/(?:^|\.)tachyon(?:summary|findings)$/i.test(commandField)) {
      var command = readField(row, commandField, core);
      sourcesFrom(command.field, command.value).forEach(function (item) { addSource(item, /(?:^|\.)threatdescription$/i.test(commandField)); });
    }
    sources.some(function (item) {
      var text = item.text;
      if (text.length > MAX_SOURCE) {
        if (onLimit) onLimit('', item.source, 'Evidence not scanned: source exceeds ' + MAX_SOURCE + ' characters');
        return false;
      }
      var sections = item.labelled ? commandSections(text) : [{ section: 'Command line', start: 0, end: text.length }];
      if (sections.length > MAX_SECTIONS) {
        if (onLimit) onLimit('', item.source, 'Evidence not scanned: source exceeds ' + MAX_SECTIONS + ' command sections');
        return false;
      }
      return sections.some(function (section) { return visit(item, section); });
    });
  }

  function visitReferencedFiles(text, section, first, visit) {
    var regex = new RegExp('\\.(?:' + EXTENSIONS + ')', 'gi'), match;
    var sectionText = text.slice(section.start, section.end);
    while ((match = regex.exec(sectionText))) {
      var dot = section.start + match.index, end = section.start + regex.lastIndex;
      if (!rightBoundary(text, end, section.end)) continue;
      var span = filenameSpan(text, dot, end, section.start);
      if (!span || span.start >= first.start && span.end <= first.end) continue;
      if (visit(span) === false) break;
    }
  }

  function leadingArguments(args) {
    var head = [], remaining = args.trimStart();
    while (head.length < 12) {
      var token = /^[^\s;|&<>]+/.exec(remaining);
      if (!token) break;
      var value = token[0];
      var option = /^((?:-{1,2}|\/)[a-z][a-z0-9_-]{0,62})(?:([=:])(.*))?$/i.exec(value);
      if (option) {
        head.push(option[1] + (option[2] || ''));
        if (option[2]) break;
      } else if (!head.length && /^[a-z][a-z0-9_-]{0,31}$/i.test(value)) head.push(value);
      else break;
      remaining = remaining.slice(value.length).trimStart();
    }
    return head;
  }

  function hasSeparateCommand(args) {
    var quote = '';
    for (var i = 0; i < args.length; i++) {
      var ch = args[i], next = args[i + 1];
      if ((ch === '\\' || ch === '`') && (next === '"' || next === "'")) { i++; continue; }
      if (quote) { if (ch === quote) quote = ''; }
      else if (ch === '"' || ch === "'") quote = ch;
      else if (/[;|&<>\r\n]/.test(ch)) return true;
    }
    return quote !== '';
  }

  function commandMatches(row, mapping, core) {
    var matches = [], commandField = (mapping || {}).commandline;
    if (/(?:^|\.|\[")(?:tachyon(?:summary|findings)|(?:grand)?parent[ _-]*(?:process[ _-]*)?(?:command|cmd)[ _-]*line)(?:$|"\])/i.test(commandField || '')) commandField = '';
    visitCommands(row || {}, commandField, core, function (item, section) {
      if (section.end - section.start > MAX_COMMAND_LENGTH) return false;
      var text = item.text.slice(section.start, section.end);
      var original = text.trim();
      if (!original || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(original)) return false;
      var start = section.start + text.indexOf(original), end = start + original.length;
      var first = firstToken(item.text, start, end);
      var launcher = item.text.slice(first.start, first.end);
      if (/^["']/.test(launcher)) launcher = launcher.slice(1, -1);
      launcher = launcher.split(/[\\/]/).pop();
      if (!launcher || invalidReference(launcher) || !/^[a-z0-9_\u0080-\uffff][a-z0-9_\u0080-\uffff .()+-]{0,127}$/i.test(launcher)) return false;
      if (/\s/.test(launcher) && !/\.[a-z0-9]{1,12}$/i.test(launcher)) return false;
      var args = item.text.slice(first.end, end);
      if (!/^\s+[^\s;|&<>]/.test(args) || /^(?:not (?:available|found|reported)|no command (?:line|available)|unable to .*)$/i.test(original)) return false;

      var last = null;
      if (!hasSeparateCommand(args)) {
        visitReferencedFiles(item.text, { start: start, end: end }, first, function (span) { last = span; });
      }
      var kind = 'exact', value = original;
      if (last && end - last.end <= MAX_ANCHOR_TAIL) {
        var operator = item.text.slice(start, first.start).trim();
        var head = [operator, launcher].filter(Boolean).concat(leadingArguments(args));
        value = head.join(' ') + ' … ' + last.value;
        kind = 'anchors';
      }
      matches.push({ value: value, kind: kind, source: item.source, section: section.section, start: start, end: end, text: original });
      return matches.length >= MAX_COMMAND_MATCHES;
    });
    return matches;
  }

  function extract(row, mapping, core) {
    row = row || {}; mapping = mapping || {}; core = core || {};
    var out = { names: [], reported: [], references: [], excluded: [], recovered: false };
    var nameSeen = new Set(), reportedSeen = new Set(), excludedSeen = new Set(), refSeen = new Set();
    function addName(value) { if (!nameSeen.has(value)) { nameSeen.add(value); out.names.push(value); } }
    function exclude(value, source, reason) {
      var key = source + '\u0000' + value + '\u0000' + reason;
      if (!excludedSeen.has(key)) { excludedSeen.add(key); out.excluded.push({ value: value, source: source, reason: reason }); }
    }
    var field = readField(row, mapping.filename, core);
    var reported = typeof core.splitEvidenceList === 'function' ? core.splitEvidenceList(field.value) : fallbackList(field.value);
    reported.forEach(function (value) {
      value = String(value);
      var reason = invalidFilename(value);
      if (reason) exclude(value, field.field, reason);
      else if (!nameSeen.has(value)) { out.reported.push({ value: value, source: field.field, kind: 'reported' }); reportedSeen.add(value); addName(value); }
    });
    if (out.reported.length && !out.excluded.length) return out;

    visitCommands(row, mapping.commandline, core, function (item, section) {
      var first = firstToken(item.text, section.start, section.end);
      visitReferencedFiles(item.text, section, first, function (span) {
        if (reportedSeen.has(span.value)) return;
        var key = item.source + '\u0000' + span.start + '\u0000' + span.end;
        if (refSeen.has(key)) return;
        if (out.references.length >= MAX_REFERENCES) { exclude('', item.source, 'Remaining evidence not scanned: reference limit reached'); return false; }
        refSeen.add(key);
        out.references.push({ value: span.value, source: item.source, section: section.section, start: span.start, end: span.end, kind: 'command-reference', excerpt: item.text.slice(Math.max(section.start, span.start - 60), Math.min(section.end, span.end + 60)) });
        addName(span.value);
      });
    }, exclude);
    out.recovered = out.references.length > 0;
    return out;
  }

  return { extract: extract, commandMatches: commandMatches };
});
