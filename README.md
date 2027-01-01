# AntPatrol

Watch the commands flowing through [AntTP](https://github.com/traktion/AntTP) as a 3D ant colony.

Each command is an ant carrying its item. Ants queue on their lane's rope bridge over the ravine, wait in payment batch lines until the traffic cop lets them through, pay at the toll booth (its barrier lifts as they pass), get scanned while their payment is checked, ride the helter skelter while they retry, sleep in the nest after a restart, wait at the guard post for approval, and carry what they've stored into the colony. Commands that don't pay walk the red carpet. Failed ants lie on their backs in the pit.

It is a stand-alone, read-only web app, published to Autonomi and opened through AntTP, at `http://antpatrol/`. See issues [#1](https://github.com/traktion/anttp-visualiser/issues/1) and [#2](https://github.com/traktion/anttp-visualiser/issues/2) for the plan.

It shows the commands of the AntTP it is opened through, read from its commands API (traktion/AntTP#312–#314), or made-up ones in demo mode. It never changes them: cancelling, retrying and approving commands are done in `chrome://queue`.

## Allowing AntPatrol to read AntTP's API

AntTP only serves its API at `v1.rest.api`, and only lets pages from origins listed in `--cors-allowed-origins` read it. Add the origin AntPatrol is opened at:

| Opened at | Origin to add |
|---|---|
| `http://antpatrol/` | `http://antpatrol` |
| `http://<address>/` | `http://<address>` |
| `http://localhost:18888/<address>/` (by path) | `http://localhost:18888` |
| `npm run dev` | `http://localhost:5173` |
| `npm run test:ui` / `npm run preview` | `http://localhost:4173` |

Separate several origins with commas, e.g. `--cors-allowed-origins http://antpatrol,http://localhost:5173`. In chromium-anttp, use the `http://` form even though the page shows `anttp://`. Only list pages you trust: they can spend from your wallet.

If the origin isn't allowed, AntPatrol says so, shows its origin with a copy button, and offers demo mode. The browser doesn't say why a call failed, so the same message covers AntTP not running, or not being the browser's proxy.

Allowing `http://localhost:18888` lets every page opened by path read the API, so prefer `http://antpatrol`.

## Running it locally

Needs Node 22 or later.

```bash
npm install
npm run dev
```

Then open http://localhost:5173/ for the live view, or http://localhost:5173/#demo for the demo.

For the live view, the browser needs AntTP as its proxy for `v1.rest.api` (chromium-anttp does this), and AntTP needs `--cors-allowed-origins http://localhost:5173`. The dev server itself is on localhost, so leave that out of the proxy.

### Demo mode

Demo mode makes up commands in the browser, in the same format as AntTP's commands API (traktion/AntTP#313), and serves them with the same query rules (traktion/AntTP#314). It never calls AntTP, so it needs no wallet and can't change real commands.

Settings are kept in the URL hash, so a run can be shared or repeated:

| Hash option | Meaning |
|---|---|
| `demo` | Demo mode |
| `scenario=<id>` | `normal`, `large-upload`, `blocked`, `retries`, `payments`, `approvals`, `restart` or `thousands` |
| `seed=<number>` | Fixed random seed. The same seed and scenario always give the same run |
| `speed=<n>` | `0.25`, `0.5`, `1`, `2`, `5` or `10` |
| `paused` | Start paused |
| `motion=reduced` / `motion=full` | Override the browser's reduced motion setting |

For example: `#demo&scenario=blocked&seed=42&speed=2`.

### Live mode

With no `#demo` in the URL, AntPatrol polls `GET //v1.rest.api/commands` every second for what has changed (`updated_since`), and `GET //v1.rest.api/queues` for the lanes, including empty ones. Clicking an ant fetches `GET //v1.rest.api/commands/{id}`. Pause stops polling. If AntTP can't be read, it backs off to one try every 15 seconds.

### Controls

- Drag to rotate, right-drag to pan, scroll to zoom, or use the `+`, `−` and `⌂` buttons.
- Click an ant to see its details. `F` follows it, `Esc` closes the details, `Space` pauses, `H` goes back to the whole colony.

## Tests

```bash
npm test               # unit tests (Vitest)
npx playwright install chromium   # once
npm run test:ui        # UI tests (Playwright), against the built page in demo mode
npm run typecheck
```

The UI tests drive the demo with a fixed seed through `window.__antpatrol`, a small set of test hooks in `src/main.ts`, and live mode with the API stubbed by Playwright, using responses recorded from AntTP (`tests/fixtures`).

To test against a real AntTP, with Chromium using it as its proxy (AntTP must allow `http://localhost:4173`):

```bash
ANTTP_PROXY=localhost:18888 npx playwright test --project anttp
ANTTP_PROXY=localhost:18888 ANTPATROL_URL=http://antpatrol/ npx playwright test --project anttp   # a published copy
```

To look at the scene without a browser, `SHOTS=/tmp/shots SCENARIO=thousands npx playwright test screenshot` saves screenshots.

## Building

```bash
npm run build
```

`dist/` then holds the page, with relative paths and a pinned, bundled copy of Three.js (nothing is loaded from a CDN), and `app-config.json`, which maps `""` to `index.html` for AntTP. All files are at the top level, as AntTP's archive upload keeps only file names, not folders.

## Publishing

`scripts/publish.mjs` builds the page and publishes it through AntTP (by default at `localhost:18888`; use `--proxy` or `ANTTP_PROXY` for another):

```bash
node scripts/publish.mjs                       # 1. build, and store the archive on this AntTP only
node scripts/publish.mjs --push <address>      # 2. push that archive to the network, without uploading it again
node scripts/publish.mjs --push <address> --pnr   # ...and point antpatrol at it
```

1. The first step uploads `dist/` with `POST v1.rest.api/multipart/archives` and `x-store-type: disk`, so nothing is paid for yet, and prints the archive's address. Try it at `http://localhost:18888/<address>/`, or at `http://<address>/` in chromium-anttp. Both the live view and `#demo` should work.
2. `--push` sends the same archive to the network with `POST v1.rest.api/archives/{address}` and waits for its commands to finish.
3. `--pnr` points the PNR name `antpatrol` at the archive. The first time, it registers `antpatrol` as a mutable zone (`POST v1.rest.api/pnr/mutable`), owned by the `--app-private-seed` of the AntTP it runs on. After that it only updates the zone's record (`PATCH v1.rest.api/pnr/antpatrol`), so the origin stays `http://antpatrol` and only needs allowing once. Run releases from an AntTP with the same app seed, and don't stop AntTP until the script says it is done.

Each published archive is permanent, and may be opened on a newer AntTP, so the page copes with fields, states, stages and queues it doesn't know.

## How it fits together

```
src/
  data/            API types, tolerant parsing (unknown states, stages and queues are kept, not dropped),
                   and the CommandSource interface shared by demo and live data
    demo/          seeded simulator, scenarios, and DemoSource, which answers like GET /commands
    live/          LiveSource, which reads AntTP's API, and sorts failures (blocked, HTTP error, not JSON)
  model/           Store (commands by id, with their trail of stages) and Poller (updated_since polling)
  scene/           Three.js: layout (pure), ants (instanced meshes), world, overlays, director, view
  ui/              details panel, legend, stats, connection help, URL settings
scripts/publish.mjs  build, upload, push and point antpatrol at a release
```

- **Same code for demo and live.** The scene only reads the store, which the poller fills from a `CommandSource`: `DemoSource` or `LiveSource` (`src/data/live`), which reads `//v1.rest.api`.
- **Missed steps.** If a command skips stages between polls, the store fills them in from its timestamps, progress and batches, and the ant walks through them. They are marked as inferred in its trail.
- **Lots of commands.** Ants are instanced meshes with a fixed number of slots. Each group (a lane, the toll booth, a batch and so on) draws a limited number of ants and shows "+N more"; completed commands are counted into the colony.
- **Untrusted text.** Command data is only ever shown with `textContent`.
- **Accessibility.** Each command type has a colour *and* an item shape, stages have badges, and reduced motion is respected.

## Licence

Apache 2.0, see [LICENSE](LICENSE).
