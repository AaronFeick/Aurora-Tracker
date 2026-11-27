# Aurora Tracker

Can you see the aurora from where you're standing tonight? Open the page, allow location, and it tells you: go now, wait until a certain hour, or don't bother, plus which way to look.

**Live site:** https://aaronfeick.github.io/Aurora-Tracker/ (after GitHub Pages is switched on, see [Hosting](#hosting))

It's a static site: plain HTML, CSS and JavaScript modules with no build step and no API keys. Everything runs in the browser.

## What it shows

- **A verdict for right now** at your GPS location (or any place you search or tap on the map), with the compass direction and height above the horizon to look.
- **A polar map of the auroral oval** from NOAA's OVATION model, with day/night shading, coastlines and a ring marking the sky you can actually see from your spot.
- **Aurora in view, cloud cover, darkness**: the three things that decide a night.
- **Tonight, hour by hour**: a viewing score that combines the Kp forecast, closeness to magnetic midnight, darkness, cloud and moonlight, and calls out the best window.
- **Space weather right now**: Kp, solar wind Bz, speed and density from the spacecraft NOAA marks as active (SOLAR-1, with ACE as backup), plus how long until it reaches Earth.
- **Next 3 days and next 27 days**: NOAA's Kp forecast and outlook against the Kp your location needs, with new moons marked.
- **Aurora hot spots**: Fairbanks, Yellowknife, Tromsø, Abisko, Reykjavík and others ranked by live conditions. Tap one to switch to it.
- **Your places**: pin spots with the star (home, the cabin, a friend's town) and they're waiting every time you open the page, as a row of chips at the top and a list with each one's status right now and its best hours tonight. Rename or unpin them in the place search.
- **Tell a friend**: share any place's status as a text, with a link that opens the app right on that spot (for example `?lat=46.78&lon=-92.10&name=Duluth`). Uses your phone's share sheet, or copies the message on desktop.
- **NOAA geomagnetic watches and warnings** from the last 36 hours.
- **Red light mode** to keep your night vision outside, °C/°F, and "Add to Home Screen" support.

## What's new in the 2026–27 edition

The April 2026 version broke when NOAA changed its data feeds. This rebuild:

- Reads SWPC's **new key/value JSON format** for the Kp products (in effect March 31, 2026) and still accepts the old array format.
- Gets solar wind from **`json/rtsw/rtsw_mag_1m.json` and `rtsw_wind_1m.json`**, replacing the `products/solar-wind/*` files NOAA retired on April 30, 2026. It follows the `active` flag, so it picks up **SOLAR-1** (operational since June 10, 2026) and falls back to ACE. DSCOVR data ended June 30, 2026.
- Uses the **IGRF-14** geomagnetic pole (2025–2030) for magnetic latitude and magnetic local time.
- Adds the hourly tonight timeline, the 27-day outlook, live clouds for the hot spots, tap-the-map, red light mode and the installable app manifest.
- Adds pinned places and share-with-a-friend links.
- Explains the season: Solar Cycle 25 peaked in October 2024, but the declining phase still brings big storms (G4 on November 11–12, 2025 and January 19–20, 2026).

## Data sources

| What | Source |
| --- | --- |
| Aurora probability grid (30–90 min forecast) | NOAA SWPC OVATION, `services.swpc.noaa.gov/json/ovation_aurora_latest.json` |
| Current Kp (1-minute estimate) | `services.swpc.noaa.gov/json/planetary_k_index_1m.json` |
| 3-day Kp forecast | `services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json` |
| Solar wind Bz, speed, density | `services.swpc.noaa.gov/json/rtsw/rtsw_mag_1m.json`, `rtsw_wind_1m.json` |
| 27-day outlook | `services.swpc.noaa.gov/text/27-day-outlook.txt` |
| Watches and warnings | `services.swpc.noaa.gov/products/alerts.json` |
| Cloud cover, temperature, place search | [Open-Meteo](https://open-meteo.com/) (free, no key) |
| Place name for GPS fixes | [BigDataCloud](https://www.bigdatacloud.com/) client reverse geocoding |
| Coastlines | Natural Earth via [world-atlas](https://github.com/topojson/world-atlas) on jsDelivr |

Sun and moon positions, moon phases (Meeus) and geomagnetic coordinates are computed in the browser, in `js/astro.js`.

## Hosting

The repo is ready for **GitHub Pages**:

1. On GitHub, open the repo's **Settings → Pages**.
2. Under **Build and deployment**, set **Source** to *Deploy from a branch*, then pick **main** and **/ (root)**. Save.
3. After a minute the site is live at `https://aaronfeick.github.io/Aurora-Tracker/`.

Location access needs HTTPS, which GitHub Pages provides. Any other static host works too (Cloudflare Pages, Netlify): point it at the repo root with no build command.

On a phone, open the site and use **Share → Add to Home Screen** to get it as an app icon.

## Run it locally

```sh
python3 -m http.server 8080
# open http://localhost:8080
```

Location works on `localhost`. Opening `index.html` straight from disk won't work because browsers block module scripts on `file://`.

## Tests

The astronomy and parsing code is covered by Node's built-in test runner (Node 20 or newer):

```sh
npm test
```

The tests check new and full moon times against 2026's eclipse dates, sunset and solstice sun height in Fairbanks, magnetic latitudes and magnetic midnight, and that the parsers accept both SWPC formats.

## Project layout

```
index.html            page structure and copy
css/style.css         styles, including red light mode
js/app.js             data loading, verdict, charts, location and search
js/aurora.js          NOAA feed URLs, parsers and the viewing-chance model
js/astro.js           sun, moon, moon phases, magnetic coordinates
js/map.js             the polar aurora map (canvas)
manifest.webmanifest  install-to-home-screen metadata
icons/                app icons
tests/                node --test suites
```

## Caveats

- The "Kp you need" is a rule of thumb from geomagnetic latitude. It runs a little optimistic in Europe and a little cautious in Australia and New Zealand.
- The hourly score is a guide. Substorms can light up the sky with little warning, so check back when it's close.
- Pinned places are stored in your browser (localStorage), so they're per device and per browser.
- Not affiliated with NOAA. If a feed is down, the page says which one and keeps showing everything else.
