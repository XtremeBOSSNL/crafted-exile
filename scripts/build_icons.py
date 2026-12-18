#!/usr/bin/env python3
"""Extracts currency/omen/essence icon paths from poe2db currency pages -> data-raw/icons.json"""
import re, json, html, os
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
D = os.path.join(ROOT, 'data-raw', 'poe2db', 'currency')
icons = {}
for f in sorted(os.listdir(D)):
    s = open(os.path.join(D, f), encoding='utf-8').read()
    for m in re.finditer(r'<img[^>]+src="https://cdn\.poe2db\.tw/image/(Art/2DItems/[^"]+\.webp)"[^>]*height="16"\s*/>([^<]+)</a>', s):
        icons.setdefault(html.unescape(m.group(2)).strip(), m.group(1))
    for m in re.finditer(r'<img[^>]+src="https://cdn\.poe2db\.tw/image/(Art/2DItems/[^"]+\.webp)"[^>]*/>\s*</a>\s*</div>\s*<div[^>]*>\s*<a[^>]*>([^<]+)</a>', s):
        icons.setdefault(html.unescape(m.group(2)).strip(), m.group(1))
    for m in re.finditer(r'href="(Omen_of_[A-Za-z_]+)"><img[^>]+src="https://cdn\.poe2db\.tw/image/(Art/2DItems/[^"]+\.webp)"', s):
        icons.setdefault(m.group(1).replace('_', ' '), m.group(2))
json.dump(icons, open(os.path.join(ROOT, 'data-raw', 'icons.json'), 'w'), indent=0)
print('icons', len(icons))
