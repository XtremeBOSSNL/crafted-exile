# CraftedExile

**Path of Exile 2 crafting simulator** — practise crafts on items with the game's real modifier pool, see what every currency can do to your item, track what a craft costs at current prices, share crafts as links, and run headless simulations to estimate the cost of a strategy.

🔗 **Live:** https://xtremebossnl.github.io/crafted-exile/

## Features

- **Game-accurate item display** — tooltip styled after the in-game one, with item properties (defences, weapon damage, requirements) recomputed from local mods and quality. Toggle tiers (or press <kbd>Alt</kbd>) to see prefix/suffix, tier, mod level and roll ranges.
- **Paste from the game** — hover an item, <kbd>Ctrl</kbd>+<kbd>C</kbd> (or <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>C</kbd> for exact tiers), then <kbd>Ctrl</kbd>+<kbd>V</kbd> anywhere in the app.
- **All crafting resources in a sidebar**, greyed out when they can't be used (hover to see why):
  - Transmutation / Augmentation / Regal / Alchemy / Exalted / Chaos / Annulment / Divine / Vaal / Fracturing / Hinekora's Lock
  - Greater & Perfect tiers (minimum modifier level 35/44/50/70)
  - 28 omens (Whittling, Erasure, Exaltation, Coronation, Annulment, Alchemy, Crystallisation, Necromancy, Light, Abyssal Echoes, Sovereign/Liege/Blackblooded, Putrefaction, Blessed, Sanctification, Corruption, Homogenising…)
  - Essences (Lesser → Perfect, corrupted essences) and Alloys, per item class
  - Abyssal bones (Gnawed / Preserved / Ancient) + Well of Souls reveal (choose 1 of 3)
  - Quality: Armourer's Scrap, Blacksmith's Whetstone, Arcanist's Etcher, Glassblower's Bauble, and all 26 catalysts (jewellery and Refined/jewel), with catalysed modifier values shown boosted
  - Conquerors of Wraeclast: all Forgemarks (Iron / Hide / Gold / Bloodstone, normal-Greater-Perfect), Upgrading Forgemarks (Sanguar Resin / Thread / Oil), the four Bloodvials, and the Reforging Bench — click the currency, click the modifier to mark, then reforge into Fractured / Bloodforged modifiers
  - Sockets: Artificer's Orb (max 2 on body armours and two-handers, 1 otherwise) and every rune / soul core / legacy rune with its per-class effect, searchable
- **History with back/forward** — click any step to jump back. Repeated currency is collapsed (“Chaos Orb ×20”) and expandable to each individual roll.
- **Cost tracking** — cost of the current path and total spent (including undone attempts) in Exalted/Chaos/Divine, with prices from poe.ninja refreshed every 3 hours. Click any price to override it.
- **Price check** — opens an official trade search prefilled with the item's base and modifiers.
- **Modifier pool** — exact chance of each modifier family and tier for the next added modifier, filterable, for Normal/Greater/Perfect currency.
- **Save & share without an account** — saves live in localStorage; a share link encodes *seed + start item + action list* and replays the craft exactly.
- **Craft planner** — pick target modifiers (or use a pasted item as the target) and it finds the cheapest way to make it: it searches dozens of strategies (Transmute/Alchemy/Essence starts, Greater/Perfect currency, side omens, annul vs chaos vs whittling, perfect essences & alloys, throwing bad bases away), Monte-Carlos each with live prices in parallel Web Workers, and ranks them by expected cost per finished item — with step-by-step instructions, median/unlucky cost, currency shopping list, and a replay of a successful run you can step through.
- **Strategy simulator** — define rules (“if magic and lacks T1 life → annul; if one mod → aug…”) and Monte-Carlo them in a Web Worker, or headless from the command line.

## How the data works

| What | Source |
| --- | --- |
| Mods, stats, tags, base items, translations | Game files via [RePoE (PoE2)](https://repoe-fork.github.io/poe2/) |
| Spawn weights | [poe2db](https://poe2db.tw) ModifiersCalc pages (the PoE2 client only ships 0/1 weights; real weights are community-sourced) |
| Prices | [poe.ninja](https://poe.ninja/poe2/economy) exchange API, fetched by GitHub Actions (no client-side calls to poe.ninja) |

`scripts/build_data.py` joins RePoE and poe2db into `public/data/game.json` (~130 kB gzipped). Item classes where poe2db publishes no weights (some weapon classes, jewels, flasks, charms) borrow the median weight of the same mod from other classes and are marked “weights estimated” in the UI.

Refresh after a patch:

```bash
bash scripts/fetch_data.sh   # downloads RePoE + poe2db into data-raw/
python3 scripts/build_data.py
```

## Headless simulation

The crafting engine (`src/engine`) has no DOM dependencies; the same code runs in the browser, in a Web Worker and in Node.

```bash
npm install
npm run build:cli
node dist-cli/cli.js sim examples/life-ring.json --runs 20000
node dist-cli/cli.js pool "Iron Ring" --ilvl 82
node dist-cli/cli.js replay "<share link>"
```

Programmatic use (e.g. for an optimiser that searches for the cheapest strategy):

```ts
import { GameData, CraftEngine, CraftSession, runStrategy } from './src/engine';
const eng = new CraftEngine(new GameData(json));
const s = CraftSession.fresh(eng, eng.gd.findBase('Iron Ring')!, 82, /*seed*/ 42);
s.apply('transmute'); s.apply('aug'); s.apply('regal');
s.apply('exalt', ['dextral_exaltation']);
const res = runStrategy(eng, strategy, { runs: 10000, prices });
```

### Craft planner (headless)

```bash
node dist-cli/cli.js plan --base "Iron Ring" --ilvl 82 --mod "maximum life:3" --mod "to fire resistance:2"
node dist-cli/cli.js plan --item my-item.txt --slack 1     # target = a copied item (tiers may be 1 lower)
```

```
#1  104 ex (0.42 div) per item · median 71.5 · p90 234 · 100% finish
    Essence of the Body → exalt → annul · 1 on magic (new base when bad)
      1. Orb of Transmutation on the normal base.
      2. Make the magic item hold a target modifier: Orb of Augmentation into the empty slot; if anything unwanted rolls, throw it away and transmute a fresh base.
      3. Essence of the Body to upgrade to rare with its guaranteed modifier.
      ...
```

The planner is a policy (`nextAction` in `src/engine/optimizer.ts`) with tunable knobs, searched by successive halving. New strategy ideas plug in as extra knobs.

### Strategy format

```json
{
  "base": "Iron Ring", "ilvl": 82,
  "target": { "all": [{ "text": "maximum life", "minTier": 2 }, { "text": "fire resistance", "minTier": 2 }] },
  "rules": [
    { "if": { "rarity": "normal" }, "use": "transmute" },
    { "if": { "rarity": "magic", "lacks": { "any": [{ "text": "maximum life", "minTier": 2 }] } }, "use": "annul" },
    { "if": { "rarity": "magic", "mods": [0, 1] }, "use": "aug" },
    { "if": { "rarity": "magic" }, "use": "regal" },
    { "if": { "rarity": "rare", "openSuffix": true }, "use": "exalt", "omens": ["dextral_exaltation"] }
  ],
  "maxActions": 2000
}
```

- **Conditions:** `rarity`, `mods`, `prefixes`, `suffixes` (number or `[min,max]`), `openPrefix`, `openSuffix`, `has`, `lacks` (targets), `unrevealed`, `not`.
- **Mod matchers:** `text` (substring of the mod text), `family`, `id` (mod id or id prefix), `side`, `minTier`, `minLevel`, `min` (first value).
- **Targets:** `all`, `any` + `atLeast`, `none`.
- **Currency ids:** `transmute aug regal alch exalt chaos annul divine vaal fracture hinekora`, `g…`/`p…` prefixes for Greater/Perfect (`gexalt`, `pchaos`, …), `ess:<Essence or Alloy name>`, bones (`preserved_rib`, `ancient_jawbone`, …) and `reveal` (`"pick": "best"` picks the option that best matches the target).

## Development

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # engine tests (rules, omens, share-code replay, parser, simulator)
npm run build      # static site in dist/ + CLI in dist-cli/
```

Deployment: `.github/workflows/deploy.yml` fetches prices, tests, builds and publishes to GitHub Pages on every push and every 3 hours.

## Known approximations

- Vaal Orb outcomes are modelled as equal chances of: no change, corruption enchantment, value reroll, or an extra socket.
- Desecrated (Abyssal lord) modifiers have no published weights; they use a fixed weight when the Well of Souls rolls its three options.
- Omen of Sanctification scales values by a random 80–120%.
- Unique items can be displayed but not crafted.
- Forgemarks can be applied to Magic and Rare items; the Reforging Bench is modelled as free. Bloodforged modifiers use equal weights (none are published).
- Quality currencies and catalysts add 5% / 2% / 1% on normal / magic / rare items (max 20%); switching catalyst type resets quality.
- Rune effects that touch item properties (defences, added damage, attack speed, crit...) are folded into the tooltip numbers; other rune effects are shown as text.

Fan-made; not affiliated with or endorsed by Grinding Gear Games.
