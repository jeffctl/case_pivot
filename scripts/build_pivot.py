import hashlib
import json
from pathlib import Path

root = Path(__file__).resolve().parent.parent
version = (root / 'VERSION').read_text(encoding='utf-8').strip()
assert version, 'VERSION is empty'

html = (root / 'templates' / 'case_pivot.template.html').read_text(encoding='utf-8')
decoder = (root / 'js' / 'pivot_decode.js').read_text(encoding='utf-8')

sources = {
    '/* __PIVOT_ENGINE__ */': decoder + '\n' + (root / 'js' / 'pivot_engine.js').read_text(encoding='utf-8'),
    '/* __PIVOT_EVIDENCE__ */': (
        (root / 'js' / 'pivot_evidence.js').read_text(encoding='utf-8')
        + '\n'
        + (root / 'js' / 'pivot_history.js').read_text(encoding='utf-8')
    ),
    '/* __PIVOT_SELECT__ */': (
        (root / 'js' / 'pivot_field_stats.js').read_text(encoding='utf-8')
        + '\n'
        + (root / 'js' / 'pivot_search_select.js').read_text(encoding='utf-8')
    ),
    '/* __PIVOT_UI__ */': (root / 'js' / 'pivot_ui.js').read_text(encoding='utf-8'),
}

for marker, source in sources.items():
    assert html.count(marker) == 1, marker
    assert '</script' not in source.lower(), 'Unescaped closing script tag in source'
    html = html.replace(marker, source)

capture_source = (root / 'js' / 'pivot_capture.js').read_text(encoding='utf-8')
capture = '\n'.join((
    '(() => {',
    'const module = { exports: {} };',
    decoder,
    'const { createDecoder } = module.exports;',
    capture_source,
    '})();',
))
capture_marker = '"__CAPTURE_SOURCE_JSON__"'
assert html.count(capture_marker) == 1, capture_marker
html = html.replace(capture_marker, json.dumps(capture).replace('<', '\\u003c'))

assert '__PIVOT_' not in html

dist_dir = root / 'dist'
dist_dir.mkdir(exist_ok=True)

index_out = dist_dir / 'index.html'
artifact = html.encode('utf-8')
index_out.write_bytes(artifact)
manifest = {index_out.name: hashlib.sha256(artifact).hexdigest()}
(dist_dir / 'MANIFEST.sha256.json').write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8')
print(f'Built {index_out.relative_to(root)} (v{version}): {len(artifact)} bytes')
