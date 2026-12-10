(function (global) {
  'use strict';

  var doc = global.document;
  if (!doc) return;
  var entries = new Map();
  var active = null;
  var popup = null, search = null, list = null, status = null;
  var serial = 0;

  function disabled(element) {
    if (element.disabled) return true;
    try { return element.matches(':disabled'); } catch (e) { return false; }
  }

  function optionDisabled(option) {
    return option.disabled || (option.parentElement && option.parentElement.tagName === 'OPTGROUP' && option.parentElement.disabled);
  }

  function optionHidden(option) {
    return option.hidden || (option.parentElement && option.parentElement.tagName === 'OPTGROUP' && option.parentElement.hidden);
  }

  function labelText(element) {
    if (!element) return '';
    var parts = [];
    function visit(node) {
      if (node.nodeType === 3) { parts.push(node.nodeValue || ''); return; }
      if (node.nodeType !== 1) return;
      var tag = String(node.tagName || '').toUpperCase();
      if (['SELECT', 'INPUT', 'TEXTAREA', 'BUTTON', 'SVG'].includes(tag) || node.classList.contains('field-coverage') || node.getAttribute('aria-hidden') === 'true') return;
      Array.from(node.childNodes).forEach(visit);
    }
    visit(element);
    return parts.join('').replace(/\s+/g, ' ').trim();
  }

  function selectLabel(select) {
    var explicit = select.getAttribute('aria-label');
    if (explicit) return explicit;
    var by = select.getAttribute('aria-labelledby');
    if (by) {
      var named = by.split(/\s+/).map(function (id) { return labelText(doc.getElementById(id)); }).filter(Boolean).join(' ');
      if (named) return named;
    }
    var labels = Array.from(select.labels || []);
    var text = labels.map(labelText).filter(Boolean).join(' ');
    return text || select.title || select.name || select.id || 'Options';
  }

  function optionsFor(select) {
    return Array.from(select.options).map(function (option, index) {
      return {
        option: option,
        index: index,
        text: option.label || option.textContent || '(empty)',
        coverage: option.dataset && option.dataset.coverage !== undefined ? String(option.dataset.coverage) : null,
        preview: option.dataset && option.dataset.preview !== undefined ? String(option.dataset.preview) : '',
        disabled: !!optionDisabled(option),
        hidden: !!optionHidden(option),
        group: option.parentElement && option.parentElement.tagName === 'OPTGROUP' ? option.parentElement.label : ''
      };
    }).filter(function (item) { return !item.hidden; });
  }

  function syncEntry(entry) {
    var select = entry.select, button = entry.button;
    if (!select.isConnected || !button.isConnected) return;
    var option = select.options[select.selectedIndex];
    var selected = option ? (option.label || option.textContent || '(empty)') : 'No selection';
    entry.text.textContent = selected;
    entry.label = selectLabel(select);
    button.title = selected;
    button.disabled = disabled(select) || select.options.length === 0;
    button.hidden = select.hidden;
    button.setAttribute('aria-label', entry.label + ': ' + selected);
    button.setAttribute('aria-required', select.required ? 'true' : 'false');
    button.setAttribute('aria-invalid', select.getAttribute('aria-invalid') || 'false');
    var description = select.getAttribute('aria-describedby');
    if (description) button.setAttribute('aria-describedby', description);
    else button.removeAttribute('aria-describedby');
    if (active && active.entry === entry && button.disabled) closePopup(false);
  }

  function isVisible(element) {
    if (!element || !element.isConnected || element.hidden) return false;
    if (typeof element.getClientRects === 'function' && !element.getClientRects().length) return false;
    if (typeof global.getComputedStyle === 'function') {
      var style = global.getComputedStyle(element);
      if (style.visibility === 'hidden' || style.display === 'none') return false;
    }
    return true;
  }

  function anchorVisible(button) {
    if (!isVisible(button)) return false;
    var rect = button.getBoundingClientRect();
    var viewportWidth = doc.documentElement.clientWidth || global.innerWidth;
    var viewportHeight = global.innerHeight || doc.documentElement.clientHeight;
    if (rect.bottom <= 0 || rect.top >= viewportHeight || rect.right <= 0 || rect.left >= viewportWidth) return false;
    for (var parent = button.parentElement; parent && parent !== doc.body; parent = parent.parentElement) {
      if (typeof global.getComputedStyle !== 'function') break;
      var style = global.getComputedStyle(parent);
      var clipsX = /(auto|scroll|hidden|clip)/.test(style.overflowX || style.overflow || '');
      var clipsY = /(auto|scroll|hidden|clip)/.test(style.overflowY || style.overflow || '');
      if (clipsX || clipsY) {
        var bounds = parent.getBoundingClientRect();
        if ((clipsX && (rect.right <= bounds.left || rect.left >= bounds.right)) || (clipsY && (rect.bottom <= bounds.top || rect.top >= bounds.bottom))) return false;
      }
    }
    return true;
  }

  function ensurePopup() {
    if (popup) return;
    popup = doc.createElement('div');
    popup.id = 'pivot-select-popup';
    popup.className = 'psc-popup';
    popup.hidden = true;
    var searchWrap = doc.createElement('div');
    searchWrap.className = 'psc-search-wrap';
    search = doc.createElement('input');
    search.id = 'pivot-select-search';
    search.className = 'psc-search';
    search.type = 'search';
    search.autocomplete = 'off';
    search.spellcheck = false;
    search.placeholder = 'Type to filter options';
    search.setAttribute('role', 'combobox');
    search.setAttribute('aria-autocomplete', 'list');
    search.setAttribute('aria-expanded', 'true');
    search.setAttribute('aria-controls', 'pivot-select-list');
    list = doc.createElement('div');
    list.id = 'pivot-select-list';
    list.className = 'psc-list';
    list.setAttribute('role', 'listbox');
    status = doc.createElement('div');
    status.id = 'pivot-select-status';
    status.className = 'psc-status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    status.setAttribute('aria-atomic', 'true');
    searchWrap.appendChild(search);
    popup.appendChild(searchWrap);
    popup.appendChild(list);
    popup.appendChild(status);
    search.addEventListener('input', function () { renderOptions(false); });
    popup.addEventListener('keydown', handlePopupKey, true);
    list.addEventListener('pointerdown', function (event) {
      if (event.target.closest('[data-psc-index]')) event.preventDefault();
    });
    list.addEventListener('click', function (event) {
      var option = event.target.closest('[data-psc-index]');
      if (option && active) chooseOption(Number(option.getAttribute('data-psc-index')));
    });
  }

  function positionPopup() {
    if (!active) return;
    var entry = active.entry;
    if (!anchorVisible(entry.button) || (active.dialog && !active.dialog.open)) { closePopup(false); return; }
    var rect = entry.button.getBoundingClientRect();
    var viewportWidth = doc.documentElement.clientWidth || global.innerWidth;
    var viewportHeight = global.innerHeight || doc.documentElement.clientHeight;
    var margin = 8, gap = 5;
    var longest = active.items.reduce(function (length, item) { return Math.max(length, item.text.length + (item.coverage ? item.coverage.length + 3 : 0)); }, 0);
    var preferred = Math.max(rect.width, Math.min(640, longest * 7.3 + 42), 240);
    var width = Math.max(0, Math.min(preferred, viewportWidth - margin * 2));
    var below = viewportHeight - rect.bottom - gap - margin;
    var above = rect.top - gap - margin;
    var upward = below < 220 && above > below;
    var room = Math.max(0, upward ? above : below);
    if (room < 100) {
      upward = above > below;
      room = Math.max(0, upward ? above : below);
    }
    var height = Math.min(360, room);
    popup.style.width = width + 'px';
    popup.style.setProperty('--psc-content-width', Math.max(0, width - 26) + 'px');
    popup.style.maxHeight = height + 'px';
    list.style.maxHeight = Math.max(30, height - 84) + 'px';
    popup.style.left = Math.max(margin, Math.min(rect.left, viewportWidth - width - margin)) + 'px';
    popup.style.top = '0px';
    var actualHeight = Math.min(height, popup.getBoundingClientRect().height || height);
    var top = upward ? rect.top - gap - actualHeight : rect.bottom + gap;
    popup.style.top = Math.max(margin, Math.min(top, viewportHeight - actualHeight - margin)) + 'px';
  }

  function setActive(index, scroll) {
    if (!active) return;
    active.optionIndex = index;
    Array.from(list.querySelectorAll('[data-psc-index]')).forEach(function (node) {
      var selected = Number(node.getAttribute('data-psc-index')) === index;
      node.classList.toggle('psc-active', selected);
      if (selected) {
        search.setAttribute('aria-activedescendant', node.id);
        if (scroll && typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    });
    if (index < 0) search.removeAttribute('aria-activedescendant');
  }

  function renderOptions(preferSelected) {
    if (!active) return;
    var select = active.entry.select;
    if (!select.isConnected || disabled(select)) { closePopup(false); return; }
    active.items = optionsFor(select);
    var terms = search.value.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
    active.filtered = active.items.filter(function (item) {
      var haystack = (item.text + ' ' + item.preview).toLocaleLowerCase();
      return terms.every(function (term) { return haystack.includes(term); });
    });
    list.textContent = '';
    var priorGroup = '';
    active.filtered.forEach(function (item) {
      if (item.group && item.group !== priorGroup) {
        var heading = doc.createElement('div');
        heading.className = 'psc-group';
        heading.setAttribute('role', 'presentation');
        heading.textContent = item.group;
        list.appendChild(heading);
      }
      priorGroup = item.group;
      var option = doc.createElement('div');
      option.id = 'pivot-select-option-' + item.index;
      option.className = 'psc-option';
      option.setAttribute('role', 'option');
      option.setAttribute('data-psc-index', String(item.index));
      option.setAttribute('aria-selected', select.selectedIndex === item.index ? 'true' : 'false');
      option.setAttribute('aria-disabled', item.disabled ? 'true' : 'false');
      var main = doc.createElement('div');
      main.className = 'psc-option-main';
      var name = doc.createElement('span');
      name.className = 'psc-option-name';
      name.textContent = item.text;
      main.appendChild(name);
      if (item.coverage !== null) {
        var count = doc.createElement('span');
        count.className = 'psc-option-count';
        count.textContent = item.coverage;
        main.appendChild(count);
      }
      option.appendChild(main);
      if (item.preview) {
        var preview = doc.createElement('div');
        preview.className = 'psc-option-preview';
        preview.textContent = item.preview;
        preview.title = item.preview;
        option.appendChild(preview);
      }
      option.title = item.text;
      list.appendChild(option);
    });
    if (!active.filtered.length) {
      var empty = doc.createElement('div');
      empty.className = 'psc-empty';
      empty.textContent = 'No matching options';
      list.appendChild(empty);
    }
    var enabled = active.filtered.filter(function (item) { return !item.disabled; });
    var chosen = preferSelected && enabled.find(function (item) { return item.index === select.selectedIndex; });
    setActive(chosen ? chosen.index : enabled.length ? enabled[0].index : -1, false);
    status.textContent = active.filtered.length + (active.filtered.length === 1 ? ' match' : ' matches');
    positionPopup();
    if (active) setActive(active.optionIndex, true);
  }

  function openPopup(entry, query, fromEnd) {
    syncEntry(entry);
    if (entry.button.disabled || !isVisible(entry.button)) return;
    closePopup(false);
    ensurePopup();
    var dialog = entry.select.closest('dialog[open]');
    (dialog || doc.body).appendChild(popup);
    active = { entry: entry, dialog: dialog, items: [], filtered: [], optionIndex: -1 };
    entry.button.setAttribute('aria-expanded', 'true');
    entry.button.setAttribute('aria-controls', popup.id);
    search.value = query || '';
    search.setAttribute('aria-label', 'Search ' + entry.label);
    list.setAttribute('aria-label', entry.label);
    popup.hidden = false;
    renderOptions(!query);
    if (!active) return;
    if (fromEnd && entry.select.selectedIndex < 0) {
      var enabled = active.filtered.filter(function (item) { return !item.disabled; });
      if (enabled.length) setActive(enabled[enabled.length - 1].index, true);
    }
    search.focus({ preventScroll: true });
  }

  function closePopup(restoreFocus) {
    if (!active) return;
    var entry = active.entry;
    active = null;
    entry.button.setAttribute('aria-expanded', 'false');
    entry.button.removeAttribute('aria-controls');
    if (popup) {
      popup.hidden = true;
      list.textContent = '';
      status.textContent = '';
      search.value = '';
      search.removeAttribute('aria-activedescendant');
    }
    if (restoreFocus && isVisible(entry.button) && !entry.button.disabled) entry.button.focus({ preventScroll: true });
  }

  function chooseOption(index) {
    if (!active) return;
    var entry = active.entry, select = entry.select;
    var item = active.filtered.find(function (option) { return option.index === index; });
    if (!item || item.disabled || disabled(select)) return;
    if (select.options[index] !== item.option || optionDisabled(item.option) || optionHidden(item.option)) {
      renderOptions(true);
      return;
    }
    select.selectedIndex = index;
    closePopup(true);
    select.dispatchEvent(new Event('change', { bubbles: true }));
    syncEntry(entry);
    Promise.resolve().then(function () { syncEntry(entry); });
  }

  function moveActive(direction) {
    if (!active) return;
    var enabled = active.filtered.filter(function (item) { return !item.disabled; });
    if (!enabled.length) { setActive(-1, false); return; }
    var index = enabled.findIndex(function (item) { return item.index === active.optionIndex; });
    index = index < 0 ? (direction > 0 ? 0 : enabled.length - 1) : Math.max(0, Math.min(enabled.length - 1, index + direction));
    setActive(enabled[index].index, true);
  }

  function tabAway(event) {
    var entry = active.entry, scope = active.dialog || doc, modal = !!active.dialog;
    var tabbable = Array.from(scope.querySelectorAll('a[href],button,input,select,textarea,[tabindex]')).filter(function (node) {
      return !popup.contains(node) && !disabled(node) && node.tabIndex >= 0 && !node.closest('[inert]') && isVisible(node);
    });
    tabbable = tabbable.map(function (node, index) { return { node: node, index: index, order: node.tabIndex > 0 ? node.tabIndex : Infinity }; })
      .sort(function (a, b) { return a.order - b.order || a.index - b.index; }).map(function (item) { return item.node; });
    var index = tabbable.indexOf(entry.button), nextIndex = index + (event.shiftKey ? -1 : 1);
    if (modal && tabbable.length) nextIndex = (nextIndex + tabbable.length) % tabbable.length;
    var next = index >= 0 ? tabbable[nextIndex] : null;
    closePopup(false);
    if (next) { event.preventDefault(); next.focus(); }
    else if (isVisible(entry.button)) entry.button.focus({ preventScroll: true });
  }

  function handlePopupKey(event) {
    if (!active || event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault(); event.stopPropagation(); moveActive(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Enter') {
      event.preventDefault(); event.stopPropagation();
      if (active.optionIndex >= 0) chooseOption(active.optionIndex);
    } else if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); closePopup(true);
    } else if (event.key === 'Tab') {
      event.stopPropagation(); tabAway(event);
    }
  }

  function adapt(select) {
    if (entries.has(select)) return entries.get(select);
    if (select.multiple || select.size > 1) return null;
    var button = doc.createElement('button');
    button.type = 'button';
    button.className = 'psc-button';
    button.id = 'pivot-select-trigger-' + (++serial);
    button.setAttribute('data-pivot-select-for', select.id || '');
    button.setAttribute('aria-haspopup', 'listbox');
    button.setAttribute('aria-expanded', 'false');
    var text = doc.createElement('span');
    text.className = 'psc-button-text';
    var caret = doc.createElement('span');
    caret.className = 'psc-caret';
    caret.setAttribute('aria-hidden', 'true');
    button.appendChild(text); button.appendChild(caret);
    var entry = { select: select, button: button, text: text, label: '', labels: [], originalTabIndex: select.getAttribute('tabindex'), originalAriaHidden: select.getAttribute('aria-hidden') };
    select.classList.add('psc-native');
    select.setAttribute('aria-hidden', 'true');
    select.tabIndex = -1;
    select.insertAdjacentElement('afterend', button);
    entries.set(select, entry);
    button.addEventListener('click', function () {
      if (active && active.entry === entry) closePopup(true);
      else openPopup(entry, '', false);
    });
    button.addEventListener('keydown', function (event) {
      if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
        event.preventDefault(); openPopup(entry, '', event.key === 'ArrowUp');
      } else if (event.key.length === 1) {
        event.preventDefault(); openPopup(entry, event.key, false);
      }
    });
    entry.onChange = function () {
      syncEntry(entry);
      if (active && active.entry === entry) renderOptions(true);
      Promise.resolve().then(function () { syncEntry(entry); });
    };
    select.addEventListener('change', entry.onChange);
    Array.from(select.labels || []).forEach(function (label) {
      var handler = function (event) {
        if (event.target.closest('button,input,select,textarea,a')) return;
        event.preventDefault();
        if (!button.disabled) button.focus();
      };
      label.addEventListener('click', handler);
      entry.labels.push({ label: label, handler: handler });
    });
    syncEntry(entry);
    return entry;
  }

  function removeEntry(entry) {
    if (active && active.entry === entry) closePopup(false);
    entry.select.removeEventListener('change', entry.onChange);
    entry.labels.forEach(function (pair) { pair.label.removeEventListener('click', pair.handler); });
    entry.button.remove();
    entry.select.classList.remove('psc-native');
    if (entry.originalTabIndex === null) entry.select.removeAttribute('tabindex');
    else entry.select.setAttribute('tabindex', entry.originalTabIndex);
    if (entry.originalAriaHidden === null) entry.select.removeAttribute('aria-hidden');
    else entry.select.setAttribute('aria-hidden', entry.originalAriaHidden);
    entries.delete(entry.select);
  }

  function refresh(root) {
    root = root || doc;
    entries.forEach(function (entry) {
      if (!entry.select.isConnected || !entry.button.isConnected || entry.select.multiple || entry.select.size > 1) removeEntry(entry);
    });
    var selects = [];
    if (root.tagName === 'SELECT') selects.push(root);
    if (typeof root.querySelectorAll === 'function') selects = selects.concat(Array.from(root.querySelectorAll('select')));
    selects.forEach(function (select) { var entry = adapt(select); if (entry) syncEntry(entry); });
    if (active) {
      if (!anchorVisible(active.entry.button) || (active.dialog && !active.dialog.open)) closePopup(false);
      else renderOptions(true);
    }
  }

  doc.addEventListener('pointerdown', function (event) {
    if (active && !popup.contains(event.target) && !active.entry.button.contains(event.target)) closePopup(false);
  }, true);
  doc.addEventListener('focusin', function (event) {
    if (active && !popup.contains(event.target) && !active.entry.button.contains(event.target)) closePopup(false);
  });
  doc.addEventListener('cancel', function (event) {
    if (active && active.dialog === event.target) {
      event.preventDefault(); event.stopPropagation(); closePopup(true);
    }
  }, true);
  doc.addEventListener('close', function (event) {
    if (active && active.dialog === event.target) closePopup(false);
  }, true);
  doc.addEventListener('scroll', function (event) {
    if (active && !popup.contains(event.target)) positionPopup();
  }, true);
  global.addEventListener('resize', positionPopup);
  if (global.visualViewport) {
    global.visualViewport.addEventListener('resize', positionPopup);
    global.visualViewport.addEventListener('scroll', positionPopup);
  }

  global.PivotSelect = { refresh: refresh, close: function () { closePopup(false); } };
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', function () { refresh(); }, { once: true });
  else refresh();
})(typeof window !== 'undefined' ? window : globalThis);
