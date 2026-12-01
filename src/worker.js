/**
 * japan.jeffventures.org — Cloudflare Worker
 *
 * Serves the Japan conditions dashboard (static files from ./public via the
 * ASSETS binding) and provides /api/conditions, which aggregates live data:
 *   - Forecast: Open-Meteo multi-model (best_match, GFS, ECMWF IFS, ICON)
 *     for all 32 locations (10 places + 22 resorts), 7 days — snowfall in
 *     cm, temps in °C, wind in km/h — plus hourly snowfall + freezing level
 *     for the 10 places (snow level and day/night splits).
 *   - Official forecast: JMA (Japan Meteorological Agency) bosai forecast
 *     API, 6 prefectural offices — today/tomorrow condition category
 *     (Clear/Cloudy/Rain/Snow, from JMA's published weather-code ranges)
 *     + 7-day weather codes and precipitation probabilities per place.
 *     JMA publishes no snowfall amounts in this feed, so Open-Meteo
 *     carries the snow numbers and JMA is the official second opinion on
 *     conditions. The raw Japanese forecast text is kept in the API
 *     response (`textJa`) but not machine-translated on the page.
 *   - Lift status: NONE. There is no mtnpowder/POWDR equivalent in Japan
 *     and no usable lift-status feed was found (verified Dec 1-2, 2026):
 *     Liftie is Cloudflare-bot-blocked (403 "Just a moment" from datacenter
 *     fetches, same as for the Tahoe site); SnowJapan is a Wix site with no
 *     public API; the resorts' own snow-report pages are server-rendered
 *     HTML with no JSON feed (Niseko's wp-json endpoints return the
 *     homepage; Hakuba Valley's snow page loads its data client-side).
 *     Every resort therefore shows "Status unavailable" with a link to its
 *     official site — the page never guesses open/closed. If a clean feed
 *     appears later, add a fetcher here per resort (same pattern as the
 *     Tahoe Worker's direct lift sources).
 *   - Season passes per resort (ikon/epic), verified Dec 1-2, 2026 against
 *     the official pass rosters and the resorts' own pass pages:
 *     Ikon (7 days each, 2026-27): Niseko United (all four areas), Furano,
 *     APPI, Zao Onsen, Shiga Kogen (days shared across its 18 areas).
 *     Epic (5 consecutive days each, 2026-27): Hakuba Valley (all ten
 *     resorts incl. the six listed here) and Rusutsu. The other nine
 *     resorts are on no Ikon/Epic pass. Note Myoko Suginohara and Arai
 *     are Ikon, but the Myoko resort listed here is Akakura Onsen, which
 *     is NOT on Ikon — do not conflate them.
 *   - Resort lift/run totals: resort-published course counts where verified
 *     Dec 1-2, 2026 (Niseko four areas from the operators' course tables;
 *     Rusutsu 18/37, Furano 9/28, Kiroro 9/23, Appi 7/21, Zao 30/26,
 *     Hakuba six from Riding Japan's Oct 2026 resort table, Nozawa 17/43,
 *     Shiga Kogen 45/100, Akakura 14/17, Gala 11/16, Naeba 12/24,
 *     Kagura 17/30); Asahidake 1/7 from OpenSkiMap (ropeway only).
 *
 * No API keys. Response is cached 5 minutes (Cache API + Cache-Control).
 * Free-tier budget: one /api/conditions call makes 8 upstream fetches
 * (2 Open-Meteo + 6 JMA), far under the 50 subrequest/request limit.
 */

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const CACHE_TTL_SECONDS = 300;

/* Resort metadata. `region` drives the filter chips (hokkaido / tohoku /
   nagano / niigata). `passes` is the 2026-27 multi-resort pass affiliation
   (ikon / epic, or [] for none) — see header comment. `note` is a short
   verified operating note shown on the card when present. All 22 site URLs
   were fetched live Dec 1-2, 2026 and return 200 (Cortina's official site
   currently shows a maintenance notice — the URL is still its official
   site; Akakura's site loads fine in a browser but refused this harness's
   fetches, so its URL is the official one cited by Myoko Tourism). */
const RESORTS = [
  // Hokkaido
  { name: 'Grand Hirafu',   slug: 'hirafu',      region: 'hokkaido', lat: 42.869, lon: 140.700, site: 'https://en.grand-hirafu.jp/',        lifts: 10, runs: 21, passes: ['ikon'] },
  { name: 'Hanazono',       slug: 'hanazono',    region: 'hokkaido', lat: 42.883, lon: 140.683, site: 'https://hanazononiseko.com/en/',     lifts: 4,  runs: 12, passes: ['ikon'] },
  { name: 'Niseko Village', slug: 'nisekovillage', region: 'hokkaido', lat: 42.847, lon: 140.680, site: 'https://www.niseko-village.com/',   lifts: 8,  runs: 29, passes: ['ikon'] },
  { name: 'Annupuri',       slug: 'annupuri',    region: 'hokkaido', lat: 42.857, lon: 140.650, site: 'https://www.annupuri.info/en/',      lifts: 6,  runs: 13, passes: ['ikon'] },
  { name: 'Rusutsu',        slug: 'rusutsu',     region: 'hokkaido', lat: 42.734, lon: 140.914, site: 'https://rusutsu.com/',              lifts: 18, runs: 37, passes: ['epic'] },
  { name: 'Furano',         slug: 'furano',      region: 'hokkaido', lat: 43.333, lon: 142.340, site: 'https://www.princehotels.com/en/ski/furano/', lifts: 9, runs: 28, passes: ['ikon'] },
  { name: 'Kiroro',         slug: 'kiroro',      region: 'hokkaido', lat: 43.062, lon: 141.009, site: 'https://www.kiroro.co.jp/',           lifts: 9,  runs: 23, passes: [] },
  { name: 'Asahidake',      slug: 'asahidake',   region: 'hokkaido', lat: 43.656, lon: 142.816, site: 'https://asahidake.hokkaido.jp/',      lifts: 1,  runs: 7,  passes: [], note: 'Ropeway-only mountain — backcountry terrain, no groomed resort lifts beyond the ropeway.' },
  // Tohoku
  { name: 'Appi Kogen',     slug: 'appi',        region: 'tohoku',   lat: 39.983, lon: 140.969, site: 'https://www.appi.co.jp/ski/',         lifts: 7,  runs: 21, passes: ['ikon'] },
  { name: 'Zao Onsen',      slug: 'zao',         region: 'tohoku',   lat: 38.160, lon: 140.410, site: 'https://www.zao-ski.or.jp/',          lifts: 30, runs: 26, passes: ['ikon'] },
  // Nagano (Hakuba Valley + Nozawa + Shiga Kogen)
  { name: 'Happo-One',      slug: 'happo',       region: 'nagano',   lat: 36.704, lon: 137.827, site: 'https://www.happo-one.jp/',           lifts: 21, runs: 16, passes: ['epic'] },
  { name: 'Hakuba 47',      slug: 'hakuba47',    region: 'nagano',   lat: 36.677, lon: 137.823, site: 'https://www.hakuba47.co.jp/',         lifts: 7,  runs: 8,  passes: ['epic'] },
  { name: 'Goryu',          slug: 'goryu',       region: 'nagano',   lat: 36.665, lon: 137.827, site: 'https://www.hakubaescal.com/',        lifts: 12, runs: 15, passes: ['epic'] },
  { name: 'Iwatake',        slug: 'iwatake',     region: 'nagano',   lat: 36.725, lon: 137.846, site: 'https://www.iwatake.jp/',             lifts: 9,  runs: 13, passes: ['epic'] },
  { name: 'Tsugaike',       slug: 'tsugaike',    region: 'nagano',   lat: 36.756, lon: 137.852, site: 'https://www.tsugaike.gr.jp/',         lifts: 14, runs: 10, passes: ['epic'] },
  { name: 'Cortina',        slug: 'cortina',     region: 'nagano',   lat: 36.780, lon: 137.884, site: 'https://www.hgp.co.jp/cortina/ski/',  lifts: 6,  runs: 16, passes: ['epic'], note: 'Official site is under maintenance (Dec 2026) — ticket and resort info via Hakuba North.' },
  { name: 'Nozawa Onsen',   slug: 'nozawa',      region: 'nagano',   lat: 36.917, lon: 138.463, site: 'https://www.nozawaski.com/',          lifts: 17, runs: 43, passes: [] },
  { name: 'Shiga Kogen',    slug: 'shiga',       region: 'nagano',   lat: 36.710, lon: 138.520, site: 'https://www.shigakogen.gr.jp/',       lifts: 45, runs: 100, passes: ['ikon'], note: '18 ski areas on one all-mountain ticket.' },
  // Niigata
  { name: 'Myoko Kogen',    slug: 'myoko',       region: 'niigata',  lat: 36.891, lon: 138.176, site: 'https://akakura-ski.com/',            lifts: 14, runs: 17, passes: [], note: 'Akakura Onsen area — the Ikon resorts in Myoko are Suginohara and Arai, not Akakura.' },
  { name: 'Gala Yuzawa',    slug: 'gala',        region: 'niigata',  lat: 36.951, lon: 138.783, site: 'https://gala.co.jp/winter',           lifts: 11, runs: 16, passes: [], note: 'South area (4 courses) closed all 2026-27 season; base building is the Gala-Yuzawa Shinkansen station.' },
  { name: 'Naeba',          slug: 'naeba',       region: 'niigata',  lat: 36.794, lon: 138.775, site: 'https://www.princehotels.co.jp/ski/naeba/', lifts: 12, runs: 24, passes: [] },
  { name: 'Kagura',         slug: 'kagura',      region: 'niigata',  lat: 36.868, lon: 138.727, site: 'https://www.princehotels.co.jp/ski/kagura/', lifts: 17, runs: 30, passes: [] },
];

/* Weather places. `jma` maps the place to its JMA forecast office and the
   area codes inside that office's response: `short` = the 3-day forecast
   area (today/tomorrow condition text), `weekly` = the 7-day forecast area
   (weather codes + precip probabilities). Area codes resolved from JMA's
   area.json and verified live Dec 2, 2026:
   - Niseko/Kiroro: Shiribeshi (016030) in the Ishikari/Sorachi/Shiribeshi
     office (016000); weekly is the combined 016000 area.
   - Furano: Kamikawa (012010) in office 012000; weekly combined 012000.
   - Appi: Iwate inland (030010) in office 030000; weekly 030010.
   - Hakuba/Nozawa/Shiga Kogen: Nagano northern (200010) in office 200000.
   - Myoko: Joetsu (150030) in Niigata office 150000; weekly whole Niigata.
   - Zao: Murayama (060010) in Yamagata office 060000; weekly whole Yamagata.
   - Yuzawa (Gala/Naeba/Kagura): Chuetsu (150020) in Niigata office 150000.
   JMA temps are NOT used: the weekly temps are published only for a few
   towns per office (e.g. Asahikawa for Furano's office, Nagano city for
   Hakuba's) — too far from the resorts to attribute. Open-Meteo carries
   all temperatures. */
const PLACES = [
  { name: 'Niseko',       lat: 42.900, lon: 140.750, jma: { office: '016000', short: '016030', weekly: '016000' } },
  { name: 'Furano',       lat: 43.340, lon: 142.380, jma: { office: '012000', short: '012010', weekly: '012000' } },
  { name: 'Kiroro',       lat: 43.070, lon: 140.980, jma: { office: '016000', short: '016030', weekly: '016000' } },
  { name: 'Appi',         lat: 39.990, lon: 140.970, jma: { office: '030000', short: '030010', weekly: '030010' } },
  { name: 'Hakuba',       lat: 36.700, lon: 137.830, jma: { office: '200000', short: '200010', weekly: '200010' } },
  { name: 'Nozawa',       lat: 36.920, lon: 138.440, jma: { office: '200000', short: '200010', weekly: '200010' } },
  { name: 'Myoko',        lat: 36.890, lon: 138.180, jma: { office: '150000', short: '150030', weekly: '150000' } },
  { name: 'Shiga Kogen',  lat: 36.710, lon: 138.520, jma: { office: '200000', short: '200010', weekly: '200010' } },
  { name: 'Zao',          lat: 38.170, lon: 140.400, jma: { office: '060000', short: '060010', weekly: '060000' } },
  { name: 'Yuzawa',       lat: 36.940, lon: 138.780, jma: { office: '150000', short: '150020', weekly: '150000' } },
];

/* JMA office codes fetched (dedupe: Niseko+Kiroro share 016000,
   Hakuba+Nozawa+Shiga share 200000, Myoko+Yuzawa share 150000). */
const JMA_OFFICES = ['016000', '012000', '030000', '200000', '150000', '060000'];

async function fetchTimeout(url, ms, opts = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal, headers: { 'User-Agent': UA, ...(opts.headers || {}) } });
  } finally { clearTimeout(t); }
}

async function fetchJSON(url, ms, opts = {}) {
  const r = await fetchTimeout(url, ms, opts);
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
  return r.json();
}

/* ---- Open-Meteo (one multi-location call, 4 models, 7 days) ---- */
/* precipitation_unit=mm → snowfall_sum comes back in cm (verified live
   Dec 2, 2026: current_units.snowfall = "cm"). Headline snowfall is
   best_match; snowLo/snowHi are the spread across models. */
const OM_MODELS = ['best_match', 'gfs_seamless', 'ecmwf_ifs025', 'icon_seamless'];
function meteoURL(locs) {
  const lat = locs.map((l) => l.lat).join(',');
  const lon = locs.map((l) => l.lon).join(',');
  return `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&daily=temperature_2m_max,temperature_2m_min,snowfall_sum,wind_speed_10m_max` +
    `&current=temperature_2m,wind_speed_10m,snowfall` +
    `&timezone=Asia%2FTokyo&forecast_days=7` +
    `&temperature_unit=celsius&wind_speed_unit=kmh&precipitation_unit=mm` +
    `&models=${OM_MODELS.join(',')}`;
}

function modelVal(d, base, model, j) {
  const v = d[`${base}_${model}`] && d[`${base}_${model}`][j];
  return v == null ? null : v;
}

function normalizeMeteo(raw, locs) {
  const arr = Array.isArray(raw) ? raw : [raw];
  return arr.map((r, i) => {
    const d = r.daily || {};
    const days = (d.time || []).map((t, j) => {
      const snows = OM_MODELS.map((m) => modelVal(d, 'snowfall_sum', m, j)).filter((v) => v != null);
      const hi = modelVal(d, 'temperature_2m_max', 'best_match', j) ?? modelVal(d, 'temperature_2m_max', 'gfs_seamless', j);
      const lo = modelVal(d, 'temperature_2m_min', 'best_match', j) ?? modelVal(d, 'temperature_2m_min', 'gfs_seamless', j);
      const wind = modelVal(d, 'wind_speed_10m_max', 'best_match', j) ?? modelVal(d, 'wind_speed_10m_max', 'gfs_seamless', j);
      const snowCm = modelVal(d, 'snowfall_sum', 'best_match', j) ?? (snows.length ? snows[0] : 0);
      return {
        date: t,
        hiC: hi == null ? null : Math.round(hi * 10) / 10,
        loC: lo == null ? null : Math.round(lo * 10) / 10,
        snowCm: Math.round((snowCm || 0) * 10) / 10,
        snowLo: snows.length ? Math.round(Math.min(...snows) * 10) / 10 : null,
        snowHi: snows.length ? Math.round(Math.max(...snows) * 10) / 10 : null,
        windKmh: wind == null ? null : Math.round(wind),
      };
    });
    const c = r.current || {};
    const temp = c.temperature_2m ?? c.temperature_2m_best_match ?? null;
    const wind = c.wind_speed_10m ?? c.wind_speed_10m_best_match ?? null;
    const snow = c.snowfall ?? c.snowfall_best_match ?? null;
    return {
      name: locs[i].name,
      current: temp != null
        ? { tempC: Math.round(temp * 10) / 10, windKmh: wind == null ? null : Math.round(wind), snowCm: snow || 0 }
        : null,
      days,
    };
  });
}

/* ---- Open-Meteo hourly (10 places): snowfall + freezing level ---- */
function meteoHourlyURL(locs) {
  const lat = locs.map((l) => l.lat).join(',');
  const lon = locs.map((l) => l.lon).join(',');
  return `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&hourly=snowfall,freezing_level_height` +
    `&timezone=Asia%2FTokyo&forecast_days=7` +
    `&precipitation_unit=mm`;
}

/* Per location: { [date]: { snowDayCm, snowNightCm, snowLevelM } }.
   Day = 06:00–17:59 local, night = 18:00–05:59. Snow level = median
   freezing level (m) during hours with snow, else median all day. */
function normalizeHourly(raw, locs) {
  const arr = Array.isArray(raw) ? raw : [raw];
  const out = {};
  arr.forEach((r, i) => {
    const h = r.hourly || {};
    const times = h.time || [];
    const snow = h.snowfall || [];
    const flh = h.freezing_level_height || [];
    const byDate = {};
    times.forEach((t, k) => {
      const date = t.slice(0, 10);
      const hour = Number(t.slice(11, 13));
      const s = snow[k] || 0;
      const b = byDate[date] || (byDate[date] = { day: 0, night: 0, flhSnow: [], flhAll: [] });
      if (hour >= 6 && hour < 18) b.day += s; else b.night += s;
      if (flh[k] != null) {
        b.flhAll.push(flh[k]);
        if (s > 0.5) b.flhSnow.push(flh[k]);
      }
    });
    const days = {};
    for (const [date, b] of Object.entries(byDate)) {
      const flhList = b.flhSnow.length ? b.flhSnow : b.flhAll;
      const levelM = flhList.length ? Math.round(median(flhList) / 50) * 50 : null;
      days[date] = {
        snowDayCm: Math.round(b.day * 10) / 10,
        snowNightCm: Math.round(b.night * 10) / 10,
        snowLevelM: levelM,
      };
    }
    out[locs[i].name] = days;
  });
  return out;
}

function median(nums) {
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/* ---- JMA (bosai forecast API, no key) ---- */
/* Response is [shortForecast, weeklyForecast]. Short: timeSeries[0] has
   areas with weatherCodes + weathers (Japanese text) for today/tomorrow;
   timeSeries[1] has pops (6-hourly). Weekly: timeSeries[0] has areas with
   weatherCodes + pops for 7 days. Weather-code categories are JMA's own
   published ranges: 100-199 clear, 200-299 cloudy, 300-399 rain,
   400-450 snow. The UI shows the category + precipitation probability;
   the raw Japanese text is kept in `textJa` for reference but NOT
   machine-translated on the page — word-by-word translation of JMA's
   forecast phrasing scrambles the word order and reads worse than the
   category label. */
const JMA_CAT = { 1: 'Clear', 2: 'Cloudy', 3: 'Rain', 4: 'Snow' };
function jmaCategory(code) {
  if (code == null) return null;
  const c = JMA_CAT[String(code)[0]];
  return c || null;
}

function parseJmaOffice(json, place) {
  if (!Array.isArray(json) || json.length < 2) return null;
  const short = json[0];
  const weekly = json[1];
  const out = { today: null, tomorrow: null, days: [] };
  try {
    const ts0 = (short.timeSeries || [])[0];
    const area = ts0 && (ts0.areas || []).find((a) => a.area && a.area.code === place.jma.short);
    if (area) {
      const codes = area.weatherCodes || [];
      const texts = area.weathers || [];
      out.today = { code: codes[0] || null, cat: jmaCategory(codes[0]), textJa: texts[0] || null };
      out.tomorrow = { code: codes[1] || null, cat: jmaCategory(codes[1]), textJa: texts[1] || null };
    }
    const ts1 = (short.timeSeries || [])[1];
    const popArea = ts1 && (ts1.areas || []).find((a) => a.area && a.area.code === place.jma.short);
    if (popArea && Array.isArray(popArea.pops)) {
      const pops = popArea.pops.map((p) => (p === '' || p == null ? null : Number(p))).filter((v) => v != null);
      if (out.today) out.today.pop = pops.length ? Math.max(...pops.slice(0, 4)) : null;
      if (out.tomorrow) out.tomorrow.pop = pops.length > 4 ? Math.max(...pops.slice(4)) : null;
    }
    const wts0 = (weekly.timeSeries || [])[0];
    const warea = wts0 && (wts0.areas || []).find((a) => a.area && a.area.code === place.jma.weekly);
    if (warea) {
      const dates = wts0.timeDefines || [];
      const codes = warea.weatherCodes || [];
      const pops = warea.pops || [];
      out.days = dates.slice(0, 7).map((d, i) => ({
        date: String(d).slice(0, 10),
        code: codes[i] || null,
        cat: jmaCategory(codes[i]),
        pop: pops[i] === '' || pops[i] == null ? null : Number(pops[i]),
      }));
    }
  } catch (e) { /* malformed JMA payload: degrade to null */ }
  return out.today || out.days.length ? out : null;
}

async function fetchJma(office) {
  return fetchJSON(`https://www.jma.go.jp/bosai/forecast/data/forecast/${office}.json`, 8000);
}

/* ---- /api/conditions ---- */
async function buildConditions() {
  const meteoLocs = PLACES.concat(RESORTS.map((r) => ({ name: r.name, lat: r.lat, lon: r.lon })));

  const [meteo, meteoHourly, ...jmaList] = await Promise.all([
    fetchJSON(meteoURL(meteoLocs), 12000).catch(() => null),
    fetchJSON(meteoHourlyURL(PLACES), 12000).catch(() => null),
    ...JMA_OFFICES.map((o) => fetchJma(o).catch(() => null)),
  ]);
  const jmaByOffice = {};
  JMA_OFFICES.forEach((o, i) => { jmaByOffice[o] = jmaList[i]; });

  // Weather: Open-Meteo multi-model base; hourly snow level + day/night
  // splits for the 10 places; JMA official conditions per place.
  // NOTE: three place names share a resort name (Furano, Kiroro,
  // Shiga Kogen) — their coords are within a few km, so one shared
  // wxByName entry is intentional (same pattern as the Tahoe site,
  // where Palisades Tahoe / Heavenly are both a place and a resort).
  const wxAll = meteo ? normalizeMeteo(meteo, meteoLocs) : [];
  const wxByName = {};
  wxAll.forEach((w) => { wxByName[w.name] = w; });
  const hourlyByName = meteoHourly ? normalizeHourly(meteoHourly, PLACES) : {};

  for (const p of PLACES) {
    const w = wxByName[p.name];
    if (!w) continue;
    const hourlyMap = hourlyByName[p.name] || {};
    w.days = w.days.map((d) => {
      const h = hourlyMap[d.date];
      return {
        ...d,
        snowDayCm: h ? h.snowDayCm : null,
        snowNightCm: h ? h.snowNightCm : null,
        snowLevelM: h ? h.snowLevelM : null,
      };
    });
    const jmaJson = jmaByOffice[p.jma.office];
    w.jma = jmaJson ? parseJmaOffice(jmaJson, p) : null;
  }

  const resorts = RESORTS.map((r) => ({
    name: r.name, site: r.site, region: r.region,
    liftsTotal: r.lifts, runsTotal: r.runs,
    liftsOpen: null, runsOpen: null,
    status: 'unknown',
    source: 'unavailable',
    passes: r.passes || [],
    snow: null,
    note: r.note || null,
    statusNote: 'Live lift status unavailable — check the resort site.',
  }));

  const jmaPlaces = PLACES.filter((p) => wxByName[p.name] && wxByName[p.name].jma).length;

  return {
    updatedAt: new Date().toISOString(),
    resorts,
    weather: PLACES.map((p) => wxByName[p.name]).filter(Boolean),
    resortWx: wxByName,
    sources: {
      openMeteo: meteo ? 'live' : 'unavailable',
      jma: jmaPlaces ? 'live' : 'unavailable',
      jmaPlaces,
      liftStatus: 'unavailable',
      liftStatusNote: 'No usable lift-status feed exists for Japan resorts (Liftie bot-blocked; no resort JSON feeds found). Resort cards link to official sites.',
    },
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/conditions') {
      const cache = caches.default;
      const cacheKey = new Request(url.toString(), request);
      let res = await cache.match(cacheKey);
      if (!res) {
        try {
          const data = await buildConditions();
          res = new Response(JSON.stringify(data), {
            headers: {
              'Content-Type': 'application/json',
              'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}`,
              'Access-Control-Allow-Origin': '*',
            },
          });
          // Cache a clone; serve the original.
          await cache.put(cacheKey, res.clone());
        } catch (e) {
          return new Response(JSON.stringify({ error: 'conditions unavailable', detail: String(e) }), {
            status: 502, headers: { 'Content-Type': 'application/json' },
          });
        }
      }
      return res;
    }

    if (url.pathname === '/api/health') {
      return new Response(JSON.stringify({ ok: true, time: new Date().toISOString() }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Everything else: static files from ./public (index.html).
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response('Static assets binding (ASSETS) is not configured.', { status: 500 });
  },
};
