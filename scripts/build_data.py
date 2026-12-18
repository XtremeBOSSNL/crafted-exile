#!/usr/bin/env python3
"""
Builds the compact game-data bundle used by CraftedExile.

Inputs (see scripts/fetch_data.sh):
  data-raw/repoe/{mods,base_items}.json         -- RePoE PoE2 export (game files)
  data-raw/poe2db/pages/<Page>.html             -- poe2db "ModifiersCalc" pages (spawn weights)

Why both? The PoE2 client files only carry 0/1 spawn weights (real weights are server side).
poe2db publishes the community-sourced weights ("DropChance") per item class page, while RePoE
gives us stable mod ids, stat ids, tags and translation templates. We join the two.

Output: public/data/game.json
"""
import json, re, sys, os, html, datetime
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, 'data-raw')
OUT = os.path.join(ROOT, 'public', 'data', 'game.json')

mods = json.load(open(os.path.join(RAW, 'repoe', 'mods.json')))
bases = json.load(open(os.path.join(RAW, 'repoe', 'base_items.json')))
VERSION = open(os.path.join(RAW, 'repoe', 'VERSION')).read().strip() if os.path.exists(os.path.join(RAW, 'repoe', 'VERSION')) else 'unknown'

# ---------------------------------------------------------------- page <-> base mapping
CLASS_PAGE = {
    'Ring': 'Rings', 'Amulet': 'Amulets', 'Belt': 'Belts',
    'Bow': 'Bows', 'Buckler': 'Bucklers', 'Claw': 'Claws', 'CrestShield': 'Crest_Shields',
    'Crossbow': 'Crossbows', 'Dagger': 'Daggers', 'Flail': 'Flails', 'Focus': 'Foci',
    'One Hand Axe': 'One_Hand_Axes', 'One Hand Mace': 'One_Hand_Maces', 'One Hand Sword': 'One_Hand_Swords',
    'Warstaff': 'Quarterstaves', 'Quiver': 'Quivers', 'Sceptre': 'Sceptres', 'Spear': 'Spears',
    'Staff': 'Staves', 'Talisman': 'Talismans', 'Targe': 'Targes', 'TowerShield': 'Tower_Shields',
    'TrapTool': 'Traps', 'Two Hand Axe': 'Two_Hand_Axes', 'Two Hand Mace': 'Two_Hand_Maces',
    'Two Hand Sword': 'Two_Hand_Swords', 'Wand': 'Wands', 'LifeFlask': 'Life_Flasks',
    'ManaFlask': 'Mana_Flasks', 'UtilityFlask': 'Charms',
}
ARMOUR_CLASS = {'Body Armour': 'Body_Armours', 'Boots': 'Boots', 'Gloves': 'Gloves', 'Helmet': 'Helmets'}
ATTR_TAGS = ['str_dex_int_armour', 'str_dex_armour', 'str_int_armour', 'dex_int_armour', 'str_armour', 'dex_armour', 'int_armour']
JEWELS = {'Ruby': 'Ruby', 'Emerald': 'Emerald', 'Sapphire': 'Sapphire', 'Diamond': 'Diamond'}

# coarse category used by currencies (bones, alloys, essences...)
def category(cls):
    if cls in ('Ring', 'Amulet', 'Belt'): return 'jewellery'
    if cls in ('Body Armour', 'Boots', 'Gloves', 'Helmet', 'Buckler', 'CrestShield', 'Targe', 'TowerShield', 'Focus'): return 'armour'
    if cls in ('Quiver',): return 'quiver'
    if cls == 'Jewel': return 'jewel'
    if cls in ('LifeFlask', 'ManaFlask'): return 'flask'
    if cls == 'UtilityFlask': return 'charm'
    return 'weapon'

def page_for(b):
    cls = b['item_class']
    if cls in CLASS_PAGE: return CLASS_PAGE[cls]
    if cls in ARMOUR_CLASS:
        for t in ATTR_TAGS:
            if t in b['tags']:
                return ARMOUR_CLASS[cls] + '_' + t.replace('_armour', '')
        return None
    if cls == 'Jewel':
        return JEWELS.get(b['name'])
    return None

# ---------------------------------------------------------------- poe2db parsing
def extract_modsview(path):
    s = open(path, encoding='utf-8').read()
    i = s.find('ModsView(')
    if i < 0: return None
    j = i + len('ModsView(')
    depth = 0; k = j; instr = False; esc = False
    while True:
        ch = s[k]
        if instr:
            if esc: esc = False
            elif ch == '\\': esc = True
            elif ch == '"': instr = False
        else:
            if ch == '"': instr = True
            elif ch == '{': depth += 1
            elif ch == '}':
                depth -= 1
                if depth == 0: break
        k += 1
    return json.loads(s[j:k + 1])

def strip(s):
    s = re.sub(r'<br\s*/?>', '\n', s)
    s = re.sub(r'<[^>]+>', '', s)
    s = html.unescape(s).replace('\u2014', '-').replace('\u2013', '-')
    return s.strip()

def norm_text(s):
    s = re.sub(r'\[([^\]|]+)\|([^\]]+)\]', r'\2', s)
    s = re.sub(r'\[([^\]]+)\]', r'\1', s)
    s = s.replace('\u2014', '-').replace('\u2013', '-')
    s = re.sub(r'\s+', ' ', s).strip().lower()
    return s

# ---------------------------------------------------------------- template parsing
RANGE = re.compile(r'\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)')

def make_template(text):
    """'+(5-8) to [Strength|Strength]' -> ('+{0} to Strength', [[5,8,0]])"""
    if not text: return '', []
    t = re.sub(r'\[([^\]|]+)\|([^\]]+)\]', r'\2', text)
    t = re.sub(r'\[([^\]]+)\]', r'\1', t)
    toks = []
    def rep(m):
        a, b = m.group(1), m.group(2)
        dec = max(len(a.split('.')[1]) if '.' in a else 0, len(b.split('.')[1]) if '.' in b else 0)
        lo, hi = float(a), float(b)
        if lo > hi: lo, hi = hi, lo
        toks.append([lo if dec else int(lo), hi if dec else int(hi), dec])
        return '{%d}' % (len(toks) - 1)
    t = RANGE.sub(rep, t)
    return t, toks

# ---------------------------------------------------------------- build
out_mods = []          # list of compact mod records
mod_index = {}         # repoe id -> index in out_mods

GEN = {'prefix': 0, 'suffix': 1, 'corrupted': 2, 'unique': 3, 'essence': 4}

def add_mod(mid):
    if mid in mod_index: return mod_index[mid]
    m = mods[mid]
    tpl, toks = make_template(m.get('text') or '')
    rec = {
        'id': mid,
        'n': m.get('name') or '',
        'g': m['generation_type'],
        'l': m.get('required_level', 1),
        'f': m.get('groups') or [m.get('type')],
        't': tpl,
        'r': toks,
        'tg': m.get('implicit_tags') or [],
        'd': m['domain'],
    }
    st = m.get('stats') or []
    if st:
        rec['s'] = [[x['id'], x['min'], x['max']] for x in st]
        # map each text token to the stat it displays (best effort, by order and value)
        used = set(); ts = []
        varying = [i for i, x in enumerate(st) if x['min'] != x['max']]
        for lo, hi, _dec in toks:
            pick = None
            for i, x in enumerate(st):
                if i in used: continue
                if sorted([abs(x['min']), abs(x['max'])]) == sorted([abs(lo), abs(hi)]):
                    pick = i; break
            if pick is None:
                for i in varying:
                    if i not in used: pick = i; break
            if pick is not None: used.add(pick)
            ts.append(pick if pick is not None else -1)
        rec['ts'] = ts
    mod_index[mid] = len(out_mods)
    out_mods.append(rec)
    return mod_index[mid]

# candidate index: (gen, name, level) -> [mod ids]
cand = defaultdict(list)
cand_text = defaultdict(list)
for mid, m in mods.items():
    if m['domain'] not in ('item', 'desecrated', 'misc', 'flask', 'crafted', 'conquerors'): continue
    if m['generation_type'] not in ('prefix', 'suffix', 'corrupted'): continue
    cand[(m['generation_type'], m.get('name') or '', m.get('required_level', 1))].append(mid)
    cand_text[(m['generation_type'], norm_text(m.get('text') or ''))].append(mid)

def spawn_ok(mid, tags):
    for w in mods[mid]['spawn_weights']:
        if w['tag'] in tags:
            return w['weight'] > 0
    return False

pages = {}
unmatched = []
page_dir = os.path.join(RAW, 'poe2db', 'pages')

# representative tags per page (union of the base tags belonging to that page)
page_tags = defaultdict(set)
for bid, b in bases.items():
    if b.get('release_state') != 'released': continue
    p = page_for(b)
    if p: page_tags[p].update(b['tags'])

def match(entry, gen_name, tags, allowed_domains=None):
    name = strip(entry.get('Name', ''))
    lvl = int(entry.get('Level', 1))
    txt = norm_text(strip(entry.get('str', '')))
    if entry.get('Code') and entry['Code'] in mods:
        return entry['Code']
    c = cand.get((gen_name, name, lvl), [])
    if allowed_domains: c = [x for x in c if mods[x]['domain'] in allowed_domains]
    if len(c) > 1:
        c2 = [x for x in c if norm_text(mods[x].get('text') or '') == txt]
        if c2: c = c2
    if len(c) > 1:
        c2 = [x for x in c if spawn_ok(x, tags)]
        if c2: c = c2
    if len(c) > 1:
        fam = set(entry.get('ModFamilyList') or [])
        c2 = [x for x in c if set(mods[x].get('groups') or []) == fam]
        if c2: c = c2
    if not c:
        c = cand_text.get((gen_name, txt), [])
        if allowed_domains: c = [x for x in c if mods[x]['domain'] in allowed_domains]
        c = [x for x in c if mods[x].get('required_level', 1) == lvl] or c
    return c[0] if c else None

for fname in sorted(os.listdir(page_dir)):
    if not fname.endswith('.html'): continue
    page = fname[:-5]
    if page == 'Desecrated_Modifiers' or page not in page_tags: continue
    mv = extract_modsview(os.path.join(page_dir, fname))
    if not mv:
        print('no ModsView in', page, file=sys.stderr); continue
    tags = page_tags.get(page, set()) | {mv['opt'].get('tags', '')}
    rec = {'pool': [], 'des': [], 'ess': {}, 'cor': [], 'sock': {}}
    for e in mv.get('socketable', []):
        rn = strip(e.get('Name', ''))
        if rn and rn not in rec['sock']:
            rec['sock'][rn] = strip(e.get('str', ''))
    for e in mv.get('normal', []):
        gen = 'prefix' if str(e['ModGenerationTypeID']) == '1' else 'suffix'
        mid = match(e, gen, tags)
        if not mid:
            unmatched.append((page, strip(e.get('Name', '')), e.get('Level'))); continue
        w = int(e.get('DropChance') or 0)
        if w <= 0 and not spawn_ok(mid, tags): continue
        rec['pool'].append([add_mod(mid), w])
    for e in mv.get('desecrated', []):
        gen = 'prefix' if str(e['ModGenerationTypeID']) == '1' else 'suffix'
        mid = match(e, gen, tags, allowed_domains=('desecrated',))
        if not mid:
            unmatched.append((page, 'DES ' + strip(e.get('Name', '')), e.get('Level'))); continue
        rec['des'].append([add_mod(mid), max(1, int(e.get('DropChance') or 1))])
    rec['blood'] = []
    for e in mv.get('bloodmark', []):
        gen = 'prefix' if str(e['ModGenerationTypeID']) == '1' else 'suffix'
        mid = match(e, gen, tags, allowed_domains=('conquerors',))
        if not mid:
            unmatched.append((page, 'BLOOD ' + strip(e.get('Name', '')), e.get('Level'))); continue
        rec['blood'].append([add_mod(mid), max(1, int(e.get('DropChance') or 1))])
    for e in mv.get('corrupted', []):
        mid = e.get('Name')
        if mid in mods:
            rec['cor'].append([add_mod(mid), max(1, int(e.get('DropChance') or 1))])
    for key in ('essence', 'perfect_essence'):
        for e in mv.get(key, []):
            ess = strip(e.get('Name', ''))
            mid = e.get('Code')
            if mid in mods:
                rec['ess'][ess] = add_mod(mid)
    pages[page] = rec

# ---------------------------------------------------------------- weight fallback
# Some pages on poe2db have no real weights yet (all 0/1). For those we borrow the median
# known weight of the same mod id from other pages, else 1000, and flag the page as estimated.
known = defaultdict(list)
for page, rec in pages.items():
    ws = set(w for _, w in rec['pool'])
    if ws - {0, 1}:
        for i, w in rec['pool']:
            if w > 1: known[i].append(w)
for page, rec in pages.items():
    ws = set(w for _, w in rec['pool'])
    if not (ws - {0, 1}):
        rec['est'] = 1
        new = []
        for i, w in rec['pool']:
            k = sorted(known.get(i, []))
            new.append([i, k[len(k) // 2] if k else 1000])
        rec['pool'] = new
    else:
        rec['pool'] = [[i, w] for i, w in rec['pool'] if w > 0]

# ---------------------------------------------------------------- bases
out_bases = []
for bid, b in bases.items():
    if b.get('release_state') != 'released': continue
    p = page_for(b)
    if not p or p not in pages: continue
    imps = []
    for imp in b.get('implicits', []):
        if imp in mods: imps.append(add_mod(imp))
    props = b.get('properties') or {}
    rq = b.get('requirements') or {}
    vi = (b.get('visual_identity') or {}).get('dds_file', '')
    out_bases.append({
        'id': bid.split('/')[-1],
        'n': b['name'],
        'c': b['item_class'],
        'cat': category(b['item_class']),
        'p': p,
        'tg': b['tags'],
        'dl': b.get('drop_level', 1),
        'im': imps,
        'pr': props,
        'rq': rq,
        'w': b.get('inventory_width', 1), 'h': b.get('inventory_height', 1),
        'ic': vi.replace('.dds', '') if vi else '',
    })

# dedupe identical names (keep lowest drop level)
seen = {}
for b in sorted(out_bases, key=lambda x: x['dl']):
    seen.setdefault(b['n'], b)
out_bases = sorted(seen.values(), key=lambda x: (x['c'], x['dl'], x['n']))

icons = json.load(open(os.path.join(RAW, 'icons.json'))) if os.path.exists(os.path.join(RAW, 'icons.json')) else {}
ess_names = sorted({e for r in pages.values() for e in r['ess']})
# keep only icons of currencies the simulator models, served locally from public/icons/
src = open(os.path.join(ROOT, 'src', 'engine', 'crafting.ts')).read()
used = set(ess_names) | set(re.findall(r"name: '([^']+)'", src)) | set(re.findall(r"'(Omen of [^']+)'", src)) \
    | set(re.findall(r"\('[a-z_]+', '([^']+)'", src)) | {"Hinekora's Lock"} \
    | {n for r in pages.values() for n in r['sock']} | {k for k in json.load(open(os.path.join(RAW, 'icons.json'))) if k.endswith(' Catalyst')} \
    | {"Armourer's Scrap", "Blacksmith's Whetstone", "Arcanist's Etcher", "Glassblower's Bauble", "Artificer's Orb"} \
    | {'Crimson Iron', 'Sanguine Iron', 'Sovereign Iron', 'Scarlet Hide', 'Incurable Hide', 'Undying Hide', 'Vermilion Gold',
       'Auric Gold', 'Eternal Gold', 'Raw Bloodstone', 'Sanguar Resin', 'Sanguar Thread', 'Sanguar Oil',
       'Bloodvial of Komaki', 'Bloodvial of Eldra', 'Bloodvial of Rithva', 'Bloodvial of Sevira'}
icons = {k: 'icons/' + v.split('/')[-1] for k, v in icons.items() if k in used}
icon_dir = os.path.join(ROOT, 'public', 'icons')
os.makedirs(icon_dir, exist_ok=True)
src_paths = {v.split('/')[-1]: v for v in json.load(open(os.path.join(RAW, 'icons.json'))).values()}
import subprocess
for rel in set(icons.values()):
    f = os.path.join(ROOT, 'public', rel)
    if not os.path.exists(f):
        subprocess.run(['curl', '-sSf', '-o', f, 'https://cdn.poe2db.tw/image/' + src_paths[rel.split('/')[-1]]], check=False)
data = {
    'version': VERSION,
    'icons': icons,
    'essences': ess_names,
    'built': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%d'),
    'mods': out_mods,
    'pages': pages,
    'bases': out_bases,
}
os.makedirs(os.path.dirname(OUT), exist_ok=True)
json.dump(data, open(OUT, 'w'), separators=(',', ':'))
print('mods', len(out_mods), 'pages', len(pages), 'bases', len(out_bases), 'unmatched', len(unmatched))
for u in unmatched[:40]: print('  unmatched', u)
print('size', os.path.getsize(OUT))
