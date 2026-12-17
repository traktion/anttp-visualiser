# AntPatrol

Watch the commands flowing through [AntTP](https://github.com/traktion/AntTP) as a 3D ant colony.

Each command is an ant carrying its item. Ants queue on their lane's rope bridge over the ravine, wait in payment batch lines until the traffic cop lets them through, pay at the toll booth (its barrier lifts as they pass), get scanned while their payment is checked, ride the helter skelter while they retry, sleep in the nest after a restart, wait at the guard post for approval, and carry what they've stored into the colony. Commands that don't pay walk the red carpet. Failed ants lie on their backs in the pit.

It is a stand-alone, read-only web app, meant to be published to Autonomi and opened through AntTP. See [issue #1](https://github.com/traktion/anttp-visualiser/issues/1) for the plan.

> **Status:** phase 1. The scene, ants, camera, details panel and legend work, in demo mode only. Live data from AntTP's commands API (traktion/AntTP#312–#314) and publishing come in phase 2.

## Running it locally

Needs Node 22 or later.

```bash
npm install
npm run dev
```

Then open http://localhost:5173/#demo.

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

The UI tests drive the demo with a fixed seed through `window.__antpatrol`, a small set of test hooks in `src/main.ts`.

To look at the scene without a browser, `SHOTS=/tmp/shots SCENARIO=thousands npx playwright test screenshot` saves screenshots.

## Building

```bash
npm run build
```

`dist/` then holds the page, with relative paths and a pinned, bundled copy of Three.js (nothing is loaded from a CDN), and `app-config.json`, which maps `""` to `index.html` for AntTP.

## How it fits together

```
src/
  data/            API types, tolerant parsing (unknown states, stages and queues are kept, not dropped),
                   and the CommandSource interface shared by demo and live data
    demo/          seeded simulator, scenarios, and DemoSource, which answers like GET /command
  model/           Store (commands by id, with their trail of stages) and Poller (updated_since polling)
  scene/           Three.js: layout (pure), ants (instanced meshes), world, overlays, director, view
  ui/              details panel, legend, stats, URL settings
```

- **Same code for demo and live.** The scene only reads the store, which the poller fills from a `CommandSource`. Demo mode is one source; the REST client in phase 2 will be another.
- **Missed steps.** If a command skips stages between polls, the store fills them in from its timestamps, progress and batches, and the ant walks through them. They are marked as inferred in its trail.
- **Lots of commands.** Ants are instanced meshes with a fixed number of slots. Each group (a lane, the toll booth, a batch and so on) draws a limited number of ants and shows "+N more"; completed commands are counted into the colony.
- **Untrusted text.** Command data is only ever shown with `textContent`.
- **Accessibility.** Each command type has a colour *and* an item shape, stages have badges, and reduced motion is respected.

## Licence

Apache 2.0, see [LICENSE](LICENSE).
