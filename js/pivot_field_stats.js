(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PivotFieldStats = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var placeholders = new Set(['', 'unknown', 'n/a', 'na', 'none', 'null', 'undefined', '-', '(none)', '(null)', '<unknown>', 'not available', 'not set']);

  function defaultNormalize(value, ignoreCase) {
    if (value === null || value === undefined || typeof value === 'object') return '';
    if (typeof value === 'number' && !Number.isFinite(value)) return '';
    var text = String(value).trim();
    if (placeholders.has(text.toLowerCase())) return '';
    return ignoreCase ? text.toLowerCase() : text;
  }

  function summarize(inputCases, inputFields, options) {
    options = options || {};
    var normalize = typeof options.normalize === 'function' ? options.normalize : defaultNormalize;
    var ignoreCase = !!options.ignoreCase;
    var uniqueCases = new Map();
    (inputCases || []).forEach(function (item) {
      if (!item || (typeof item.id !== 'string' && typeof item.id !== 'number')) return;
      if (typeof item.id === 'number' && !Number.isFinite(item.id)) return;
      var id = String(item.id).trim();
      if (!id) return;
      uniqueCases.set(id, { id: id, fields: item.fields || {} });
    });
    var cases = Array.from(uniqueCases.values());
    var fields = Array.from(new Set((inputFields || []).filter(function (field) { return typeof field === 'string'; })));
    return fields.map(function (field) {
      var buckets = new Map(), populated = 0;
      cases.forEach(function (item) {
        var seenValues = new Set(), seenArrays = new Set();
        var stack = [item.fields[field]];
        while (stack.length) {
          var value = stack.pop();
          if (Array.isArray(value)) {
            if (seenArrays.has(value)) continue;
            seenArrays.add(value);
            for (var i = value.length - 1; i >= 0; i--) stack.push(value[i]);
            continue;
          }
          if (value === null || value === undefined || typeof value === 'object' || !['string', 'number', 'boolean'].includes(typeof value)) continue;
          if (typeof value === 'number' && !Number.isFinite(value)) continue;
          var normalized = normalize(value, ignoreCase);
          if (normalized === '' || normalized === null || normalized === undefined) continue;
          var key = String(normalized);
          if (seenValues.has(key)) continue;
          seenValues.add(key);
          if (!buckets.has(key)) buckets.set(key, { value: String(value), caseIds: [] });
          buckets.get(key).caseIds.push(item.id);
        }
        if (seenValues.size) populated++;
      });
      var values = Array.from(buckets.values()).map(function (bucket) {
        return { value: bucket.value, count: bucket.caseIds.length, caseIds: bucket.caseIds };
      });
      values.sort(function (a, b) { return b.count - a.count || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0); });
      return { field: field, populated: populated, total: cases.length, distinct: values.length, values: values };
    });
  }

  return { summarize: summarize };
});
