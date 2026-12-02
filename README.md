# Token Radar — make.fun token-radar-01

A dashboard that ranks pre-token DeFi protocols by what their launch would be
worth, from a sealed DefiLlama snapshot — plus a concrete farm plan for each
one.

## Model

```
implied value = TVL × category multiple × growth factor × maturity factor
```

- **Category multiple**: the median market-cap / TVL ratio of the
  token-bearing protocols in the category, shrunk toward the global median
  (8 pseudo-observations).
- **Growth factor**: from the 7-day TVL change, clamped to 0.70–1.60.
- **Maturity factor**: how long the protocol has run with no token recorded —
  0.85 at listing, full credit after two years.
- Combined multiplier clamped to 0.03–2.50.

Everything is computed at runtime from the snapshot. No protocol name and no
value is hardcoded. A protocol "records no token" when DefiLlama records
neither a CoinGecko id nor a ticker for it.

## Run

```sh
MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Writes `out/board.json`, `out/data.js`, `out/dashboard/`,
`out/screenshots/` and `out/dossier.json` (via `vendor/makefun-board.ts`).
Node 22, standard library only. Two runs on the same snapshot produce
identical bytes.

## Layout

- `main.ts` — entrypoint
- `lib/model.ts` — snapshot parsing, value model, farm-step playbooks, self-check
- `vendor/makefun-board.ts` — the kit's dossier library, byte-for-byte
- `dashboard/` — the static page (index.html, app.css, app.js; no network)
- `screenshots/` — board, detail and filtered views of the page
