#!/usr/bin/env bash
# Downloads the raw inputs for scripts/build_data.py into data-raw/.
#  - RePoE (PoE2 game-file export): mods, base items
#  - poe2db ModifiersCalc pages: community spawn weights per item class
#  - poe2db currency pages: icon paths
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p data-raw/repoe data-raw/poe2db/pages data-raw/poe2db/currency
R=https://repoe-fork.github.io/poe2
for f in mods base_items; do curl -sSf -o data-raw/repoe/$f.json $R/$f.min.json; done
curl -sSf $R/ | grep -oE 'PoE2 version [0-9.]+' | head -1 | sed 's/PoE2 version //' > data-raw/repoe/VERSION
UA="Mozilla/5.0 (CraftedExile data build; +https://github.com/XtremeBOSSNL/crafted-exile)"
PAGES=$(curl -sSf -A "$UA" https://poe2db.tw/us/Modifiers | grep -oE 'href="/us/[A-Za-z_]+#ModifiersCalc"' | sed 's/href="\/us\///;s/#ModifiersCalc"//' | sort -u)
for p in $PAGES; do curl -sSf -A "$UA" -o data-raw/poe2db/pages/$p.html "https://poe2db.tw/us/$p"; sleep 1; done
for p in Stackable_Currency Omen Essence Augment Conquerors_of_Wraeclast; do curl -sSf -A "$UA" -o data-raw/poe2db/currency/$p.html "https://poe2db.tw/us/$p"; sleep 1; done
python3 scripts/build_icons.py
