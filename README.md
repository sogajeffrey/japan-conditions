# Japan Conditions — japan.jeffventures.org

A single-page dashboard showing, at a glance:

- **Resorts** — 22 Japan ski resorts across Hokkaido, Tohoku, Nagano and
  Niigata: the four Niseko United areas (Grand Hirafu, Hanazono, Niseko
  Village, Annupuri), Rusutsu, Furano, Kiroro and Asahidake in Hokkaido;
  Appi Kogen and Zao Onsen in Tohoku; the six Hakuba Valley resorts
  (Happo-One, Hakuba 47, Goryu, Iwatake, Tsugaike, Cortina), Nozawa Onsen
  and Shiga Kogen in Nagano; Myoko Kogen (Akakura Onsen), Gala Yuzawa,
  Naeba and Kagura in Niigata. Each card shows lift/run totals, Ikon/Epic
  pass badges, and a 3-day snow forecast in cm (with inches). A region
  filter (All / Hokkaido / Tohoku / Nagano / Niigata) with counts filters
  the resort grid, and every resort name links to its official site.
- **Weather** — today + next 6 days for Niseko, Furano, Kiroro, Appi,
  Hakuba, Nozawa, Myoko, Shiga Kogen, Zao and Yuzawa. Snow in cm (inches
  in brackets), temperatures in °C (°F), wind in km/h (mph), snow level
  in m (ft), and day/night snowfall splits from Open-Meteo's multi-model
  forecast — plus the Japan Meteorological Agency's official forecast
  (condition + precipitation probability) per place. The same region
  filter chips sit above the weather cards and share one selection with
  the resort grid. Counts: All 10 places, Hokkaido 3, Tohoku 2, Nagano 3,
  Niigata 2. Pure client-side filtering — zero extra fetches.

**Lift status is not available, by design.** Japan has no mtnpowder/POWDR
equivalent and no usable lift-status feed was found (checked Dec 1–2,
2026): Liftie is bot-blocked from datacenter fetches, SnowJapan is a Wix
site with no public API, and the resorts' own snow-report pages publish no
JSON feed (Niseko's wp-json endpoints return the homepage; Hakuba Valley's
snow page loads its data client-side). So every resort shows "Status
unavailable" with a link to its official site, and the site's core value
is the snow + weather forecast + resort links. The page never guesses
open/closed. If a clean feed appears later, add a per-resort fetcher in
`src/worker.js` (same pattern as the Tahoe Worker's direct lift sources).

**No roads section, by design.** JARTIC publishes open data but no live
per-route API a Worker can call, and NEXCO's iHighway is an app/website
with no public API. The footer links both (JARTIC + NEXCO iHighway) for
driving conditions instead of faking a roads feed.

Hosted entirely on the **Cloudflare Workers free tier** — no server, no keys,
no paid services. The Worker serves the page and fetches all the live data
server-side (which also avoids browser CORS problems).

## How it works

```
Browser ──► Worker (japan.jeffventures.org)
              ├─ /api/conditions ──► Open-Meteo multi-model forecast
              │                    │  (32 locations, 7 days: snowfall cm,
              │                    │  temps °C, wind km/h)
              │                    ├─ Open-Meteo hourly (10 places:
              │                    │  snowfall + freezing level → snow
              │                    │  level and day/night splits)
              │                    └─ JMA bosai forecast API (6 prefectural
              │                       offices: official condition text for
              │                       today/tomorrow + 7-day weather codes
              │                       and precipitation probabilities)
              └─ /* ──► static index.html from ./public
```

- `/api/conditions` is cached for **5 minutes** (Cache API + `Cache-Control`),
  so repeat visitors don't hammer the sources.
- One conditions call makes **8 upstream fetches** (2 Open-Meteo + 6 JMA),
  far under the Workers free-tier limit of 50 subrequests per request.
- **Season passes:** each resort carries a `passes` array (`ikon` /
  `epic`, or `[]` for no major pass), verified Dec 1–2, 2026 against the
  official pass rosters and the resorts' own pass pages. Ikon (7 days each,
  2026–27): Niseko United (all four areas), Furano, Appi Kogen, Zao Onsen,
  Shiga Kogen (days shared across its 18 areas). Epic (5 consecutive days
  each, 2026–27): Hakuba Valley (all ten resorts, including the six listed
  here) and Rusutsu. The other nine resorts are on neither pass. Note:
  Myoko Suginohara and Arai are Ikon, but the Myoko resort listed here is
  Akakura Onsen, which is NOT on Ikon — do not conflate them. Madarao
  (new on Ikon for 2026–27) is not listed; it is a possible addition.
- **Resort lift/run totals:** resort-published course counts where verified
  Dec 1–2, 2026 (Niseko four areas from the operators' course tables;
  Rusutsu 18/37, Furano 9/28, Kiroro 9/23, Appi 7/21, Zao 30/26, Hakuba
  six from Riding Japan's Oct 2026 resort table, Nozawa 17/43, Shiga Kogen
  45/100, Akakura 14/17, Gala 11/16, Naeba 12/24, Kagura 17/30);
  Asahidake 1/7 from OpenSkiMap (ropeway only). Counts are named courses,
  not mapped piste segments — OpenSkiMap segment counts run higher and
  were not used.
- The page auto-refreshes every 10 minutes. Without the Worker (e.g. the
  preview), it fetches the Open-Meteo forecast directly in the browser and
  shows resorts with links only.

## Files

| File | What it is |
|---|---|
| `public/index.html` | The whole dashboard (HTML + CSS + JS, no framework) |
| `src/worker.js` | Worker: serves the page, aggregates `/api/conditions` |
| `wrangler.toml` | Worker name, entrypoint, static-assets config |
| `README.md` | This guide |

## Deploy (Jeff — on your Cloudflare account)

### 1. Prerequisites

- A Cloudflare account with the **jeffventures.org** zone active on
  Cloudflare (DNS managed there).
- Node.js 18+ and npm on your Mac (`node -v` to check; install from
  https://nodejs.org if needed).

### 2. Deploy the Worker

```bash
cd ~/japan-site              # wherever you put these files
npx wrangler login           # opens Cloudflare in your browser — approve it
npx wrangler deploy          # uploads the Worker + the page
```

First deploy gives you a `*.workers.dev` URL, e.g.
`https://japan-conditions.<your-subdomain>.workers.dev`. Open it and check
that the page loads and `/api/conditions` returns JSON
(`https://<that-url>/api/conditions`).

### 3. Attach japan.jeffventures.org

In the Cloudflare dashboard:

1. **Workers & Pages** → click **japan-conditions** → **Settings** →
   **Domains** → **Add custom domain** → enter `japan.jeffventures.org` →
   **Add domain**. Cloudflare creates the DNS record for you.
2. (Alternative: add a `CNAME` in **DNS → Records**: name `japan`, target
   `japan-conditions.<your-subdomain>.workers.dev`, proxied/on.)

Wait a minute for DNS, then open https://japan.jeffventures.org. The lock
icon should show a valid certificate — Cloudflare issues it automatically.

### 4. Verify

- Page loads, "Live · via Cloudflare Worker" pill is green.
- Resorts show snow forecasts in cm; any resort shows "Status
  unavailable" with a link to its official site (expected — no lift feed).
- Weather cards show JMA today/tomorrow lines.
- `/api/health` returns `{"ok": true, ...}`.

### 5. Updating later

Edit `public/index.html` or `src/worker.js`, then run
`npx wrangler deploy` again. That's it — no server to restart.

## Free-tier limits to know about

- **100,000 requests/day** on the Workers free tier. Each page load is
  ~2 requests (page + API call), and the API response is cached 5 minutes,
  so this site would need ~50k visitors/day to come close. No risk of a bill
  — Cloudflare doesn't charge overages on the free tier; requests past the
  limit just get an error page until the next day.
- **CPU time**: 10 ms per request on free tier (the aggregation is mostly
  waiting on upstream fetches, which don't count against CPU).
- **No Cron Triggers on free tier** — not needed; data is fetched on demand
  and cached.
- **No secrets/keys** — every source here is a free public feed.

## Data sources (verified live Dec 1–2, 2026)

| Source | URL | What it gives | Notes |
|---|---|---|---|
| Open-Meteo | `https://api.open-meteo.com/v1/forecast` | 7-day multi-model forecast (best_match, GFS, ECMWF IFS, ICON) for all 32 locations + hourly snowfall/freezing level for the 10 places | Free, no key, CORS-enabled. `precipitation_unit=mm` returns snowfall in cm. The model spread gives the snowfall range; hourly data gives the snow level and day/night splits |
| JMA (Japan Meteorological Agency) | `https://www.jma.go.jp/bosai/forecast/data/forecast/<office>.json` (offices 016000, 012000, 030000, 060000, 200000, 150000) | Official forecast: today/tomorrow condition category + 7-day weather codes and precipitation probabilities | Free, no key. No snowfall amounts in this feed — Open-Meteo carries the snow numbers. Weather-code categories are JMA's published ranges (100s clear, 200s cloudy, 300s rain, 400s snow). The raw Japanese forecast text is kept in the API response (`textJa`) but not machine-translated on the page — word-by-word translation scrambles JMA's phrasing. JMA temps are not used: weekly temps are published only for a few towns per office (e.g. Asahikawa, Nagano city), too far from the resorts to attribute |
| Season-pass rosters | ikonpass.com, epicpass.com / Vail, plus the resorts' own pass pages | Which of Ikon / Epic each resort is on, 2026–27 | Verified Dec 1–2, 2026. Ikon: Niseko United, Furano, Appi, Zao, Shiga Kogen (7 days each). Epic: Hakuba Valley + Rusutsu (5 consecutive days each). Static data in `src/worker.js` (`RESORTS[].passes`) |
| Resort lift/run totals | Resorts' own published figures (see header comment in `src/worker.js`) + OpenSkiMap | Lift and course counts per resort | Static data, not fetched live. Asahidake 1/7 is OpenSkiMap (ropeway only) |
| Lift status | — | — | **No source.** Liftie is Cloudflare-bot-blocked (403 from datacenter fetches); SnowJapan is a Wix site with no public API; Niseko's wp-json endpoints return the homepage and Hakuba Valley's snow page loads data client-side, so no resort JSON feed exists to parse. Resorts show "Status unavailable" with a link to the official site |
| Roads | — | — | **No live feed built in.** JARTIC publishes open data but no live per-route API a Worker can call; NEXCO iHighway is an app/website with no public API. Footer links JARTIC (`jartic.or.jp`) and NEXCO iHighway (`ihighway.jp`) instead |

## Troubleshooting

- **Page loads but weather says "unavailable"**: check
  `/api/conditions` in your browser. If it 502s, an upstream source is down
  (usually Open-Meteo or JMA). The page keeps working off the other sources.
- **A resort's link goes to a maintenance page**: Cortina's official site
  (`hgp.co.jp/cortina/ski/`) was under maintenance in Dec 2026 (PHP
  vulnerability) with links to Hakuba North for tickets and info. The URL
  is still the resort's official site; check it again later.
- **Custom domain shows a Cloudflare error**: DNS can take a few minutes.
  Check **DNS → Records** for the `japan` record and that the Worker has
  the custom domain attached under **Settings → Domains**.
- **`wrangler deploy` fails on the assets binding**: make sure your wrangler
  is recent (`npx wrangler --version`, want 3.x+). `npm i -g wrangler` to
  upgrade.

## Support

[🦋 Follow on Bluesky](https://bsky.app/profile/jeffventures.bsky.social) · [☕ Buy me a coffee](https://buymeacoffee.com/jeffventures)
