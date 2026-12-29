# TubeCAM (Starfire 5-Axis Fiber Laser)

Design tube parts in 3D and export validated EIA G-code (`.cnc`) for a **5-axis fiber-laser tube cutter** controlled by **Starfire CNC** (`SF-2100C` / `SF-2100S` / `SF-2200S` / `SF-2300S`):

- **X** along the tube
- **Y** lateral offset across the centerline (`Y0.000` on center)
- **Z** capacitive nozzle standoff height above the tube surface
- **A / C** fixed rotary chuck angle (degrees or surface distance at max radius)
- **B** bevel-head tilt angle (`B0.000` vertical, configurable `±bevelLimit`, default `±45°`)

## Try it

```bash
npm install
node build.mjs --preview
```

Open `dist/preview.html`. It is a single file that works offline.

## What it does

- Round, square, and rectangular tube in mild steel (`O2`), stainless steel (`N2`), or aluminium (`N2`).
- Verified **1–6 kW IPG/Raycus** fiber-laser starting tables (feed, kerf, pierce delay, assist gas, laser power %, gas pressure bar, focus mm).
- End cuts: straight, miter (up to 75°), or saddle. Openings: round, slot, rectangle, polygon, and branch holes.
- **Vertical (`B0`)** or **Miter bevel (`B`)** 5-axis modes with deterministic chuck-clearance tilt envelope validation.
- **Pre-export Starfire safety validator & 5-axis dry-run interpreter:** blocks export on out-of-bounds travel, bevel/rotary limits, chuck keep-out (including tilted nozzle reach), unpaired laser/height-follower/assist-gas M-codes, rapid moves while laser is on or head is tilted (`B ≠ 0` / `Y ≠ 0`), missing `G40`/`G90`/units, invalid feed/kerf/power/gas, or non-ASCII/NaN output.
- Confirm every program against your machine's cut chart, nozzle, gas pressure, and focus, and dry-run with the laser OFF before cutting.

## Code

| Folder | Holds |
| --- | --- |
| `src/engine` | Geometry, 5-axis toolpaths, cutting tables, checks, Starfire post-processor, and deterministic safety validator |
| `src/view` | The 3D viewport and tilting fiber-laser head simulation |
| `src/assistant` | On-device parser, Claude client, and validated operations |
| `src/state` | App state, storage migration/sanitization, undo, and device host bridge |
| `src/ui` | Screens, 5-axis DRO, Starfire settings, and controls |

`npm test` runs the test suite; `npm run build` produces `dist/index.html`.
