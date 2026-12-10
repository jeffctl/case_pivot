(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./pivot_engine.js'));
  else root.PivotHistory = factory(root.PivotCore);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (core) {
  'use strict';

  const weights = { hash: 256, command: 128, pattern: 64, file: 32, host: 16, user: 8, ip: 4, rule: 2, title: 1 };
  const genericDetections = new Set([
    'alert', 'case', 'detection', 'incident', 'rule', 'trigger',
    'critical', 'high', 'medium', 'low', 'informational', 'info', 'warning',
    'new', 'open', 'pending', 'in progress', 'closed', 'resolved',
    'risk threshold', 'risk threshold exceeded', 'risk threshold reached', 'risk threshold triggered',
  ]);

  function genericDetection(kind, value) {
    if (kind !== 'rule' && kind !== 'title') return false;
    const words = value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    return !words || genericDetections.has(words) || kind === 'title' && /\brisk (?:score )?thresholds?\b/.test(words);
  }

  function indexSignals(signals, ignoreCase) {
    const index = new Map();
    for (const signal of signals || []) {
      if (!signal || !Object.hasOwn(weights, signal.kind) || typeof signal.value === 'boolean') continue;
      const value = core.normalize(signal.value, ignoreCase);
      if (!value || genericDetection(signal.kind, value)) continue;
      const key = signal.kind + ':' + value;
      if (!index.has(key)) index.set(key, signal);
    }
    return index;
  }

  function compareText(a, b) {
    return a < b ? -1 : a > b ? 1 : 0;
  }

  function compare(anchor, history, { ignoreCase = false } = {}) {
    const result = { matches: [], compared: 0, later: 0, unknownTime: 0, withoutEvidence: 0 };
    const anchorId = core.normalize(anchor?.id);
    if (!anchorId) return result;

    const current = indexSignals(anchor.signals, ignoreCase);
    const candidates = new Map();
    for (const candidate of history || []) {
      const id = core.normalize(candidate?.id);
      if (id && id !== anchorId) candidates.set(id, candidate);
    }

    for (const candidate of candidates.values()) {
      if (!Number.isFinite(anchor.time) || !Number.isFinite(candidate.time)) { result.unknownTime++; continue; }
      if (candidate.time >= anchor.time) { result.later++; continue; }
      result.compared++;

      const evidence = [];
      if (current.size) {
        for (const [key, prior] of indexSignals(candidate.signals, ignoreCase)) {
          const shared = current.get(key);
          if (shared) evidence.push({ kind: shared.kind, value: shared.value, source: shared.source, priorSource: prior.source });
        }
      }
      if (!evidence.length) { result.withoutEvidence++; continue; }

      evidence.sort((a, b) => weights[b.kind] - weights[a.kind] || compareText(String(a.value), String(b.value)));
      // Count each evidence kind once and keep rule/title-only matches below specific evidence.
      const kinds = new Set(evidence.map(signal => signal.kind));
      const score = [...kinds].reduce((sum, kind) => sum + weights[kind], 0);
      result.matches.push({ case: candidate, evidence, score });
    }

    result.matches.sort((a, b) => b.score - a.score || b.evidence.length - a.evidence.length ||
      b.case.time - a.case.time || compareText(core.normalize(a.case.id), core.normalize(b.case.id)));
    return result;
  }

  return { compare };
});
