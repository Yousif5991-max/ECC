<p align="center">
  <img src="./docs/assets/banner.svg" alt="TubeCAM - 5-Axis Fiber-Laser Tube & Pipe CAM" width="100%" />
</p>

<p align="center">
  <strong>Language:</strong>
  <a href="./README.md">English</a> |
  <a href="./docs/ar/README.md">العربية</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/tests-105%2F105%20passing-16a34a?style=flat-square" alt="Tests Passing" />
  <img src="https://img.shields.io/badge/Android%20APK-3.8%20MiB-e03110?style=flat-square&logo=android&logoColor=white" alt="Android APK" />
  <img src="https://img.shields.io/badge/PC%20Offline-3.4%20MiB%20zip-2563eb?style=flat-square" alt="PC Offline Bundle" />
  <img src="https://img.shields.io/badge/posts-Starfire%20.cnc%20%7C%20FSCUT%20.nc-0f172a?style=flat-square" alt="Controllers" />
  <img src="https://img.shields.io/badge/CAD%20kernel-OpenCascade%20WASM-f97316?style=flat-square" alt="OpenCascade WASM" />
  <img src="https://img.shields.io/badge/presets-Egypt%206m%20Ready-c2410c?style=flat-square" alt="Egypt 6m Ready" />
  <img src="https://img.shields.io/badge/theme-SigmaTUBE%20x%20SolidWorks-da291c?style=flat-square" alt="Theme" />
  <img src="https://img.shields.io/badge/license-MIT-475569?style=flat-square" alt="MIT License" />
</p>

<p align="center">
  <strong>Offline 5-axis fiber-laser tube &amp; pipe CAM for Android and PC — Starfire (<code>.cnc</code>) &amp; FSCUT / CypCut (<code>.nc</code>).</strong>
  <br />
  <a href="#ui-showcase">UI Showcase</a> ·
  <a href="#what-you-can-do-today">Features</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#egypt-6-m-shop-floor-presets">Presets</a> ·
  <a href="#release-history-main--07645593">Releases</a> ·
  <a href="#honest-scope--mandatory-safety-note">Safety</a>
</p>

---

## Why TubeCAM Exists

Most small and medium fabrication shops live in an uncomfortable gap. Full commercial tube-CAM suites cost thousands of dollars a year and lock you to a single office PC, while generic free 2D tools cannot safely handle rotary `A/C` chucks, `B`-axis bevel heads, saddle intersections, or chuck keep-out zones.

TubeCAM gives workshops a fast, free, offline tool they can actually run next to the machine:

- **Idea to cut file in minutes:** pick a standard profile (`Ø21.3–114.3 mm` pipe, `20×20–100×100` square, `40×20–120×60` box), add miter/saddle ends and holes/slots, inspect the 3D simulation, and save `.cnc` or `.nc` straight to `Downloads/TubeCAM/` for USB transfer.
- **Tuned for Egypt's mainstream 6 m setups:** one-tap presets for `2 kW` furniture/gate lines, `3 kW` general job shops, `6 kW` heavy structural cutters, and `FSCUT / TubesT` workflows — plus indicative **EGP quoting (14% VAT)**, **bilingual English / Arabic setup sheets**, and **Excel / WhatsApp-ready CSV cut lists**.
- **Safety before speed:** every export passes a deterministic 5-axis validator and dry-run interpreter that refuses to write broken, tilted-rapid, unpaired-M-code, or chuck-colliding G-code.
- **One codebase, Android + PC:** install the **3.80 MiB Android APK** on a phone right beside the pendant, or extract the **3.39 MiB offline PC bundle** on any Windows, Linux, or macOS machine.

---

## UI Showcase

<p align="center">
  <img src="./docs/assets/ui-showcase.svg" alt="TubeCAM Android UI across Tube, Simulate 5-Axis DRO, and G-code screens" width="100%" />
</p>

> Open [`docs/datasheet.html`](./docs/datasheet.html) in any browser for the interactive **SigmaTUBE SW × SolidWorks** product datasheet, live `1–6 kW` curve switcher, and energy-density risk calculator. Need the exact math? See [`docs/MATH_REFERENCE.md`](./docs/MATH_REFERENCE.md).

---

## What You Can Do Today

| Capability | What It Gives Your Shop |
| :--- | :--- |
| **Parametric 3D Tube Editor** | Round, square, and rectangular profiles with straight, miter (up to 75°), and saddle end cuts plus round, slot, rectangle, polygon, and branch openings |
| **Offline CAD Import (`STEP` / `IGES` / `BREP`)** | Real **OpenCascade WASM** (`occt-import-js`) reader running locally on phone and PC with zero server upload |
| **Dual Controller Output** | **Starfire `.cnc`** (`M07`/`M08`, `G94`/`G93`, `G04 P`/`X`/internal) and **FSCUT / CypCut `.nc`** (`M03`/`M05`, explicit `G04` dwell gate, open `tubecam.fscut.job/v1` JSON manifest) |
| **1–6 kW Fiber-Laser Tables** | Starting speed, kerf, pierce delay, assist gas (`O2` / `N2` / `Air`), pressure, power %, and focus for mild steel, stainless 304, and aluminium 6061 |
| **Pre-Cut Risk Estimator** | Plain-English `low` / `medium` / `high` / `unknown` dross and pierce warnings based on energy density versus the table baseline |
| **Closed-Loop 5-Axis Simulation** | Plays back the exact generated `.cnc` / `.nc` block-by-block with a live `X/Y/Z/A/B` DRO, spark spray, rapid overlay, camera presets, and collision collar |
| **Real STL Digital-Twin Slots** | Load your own binary or ASCII `.stl` meshes for front chuck/jaws, rear chuck, laser head, steady rest, and enclosure right inside the 3D view |
| **6 m Bar Nesting, Quoting & Docs** | First-Fit Decreasing bar nesting with common-line savings, EGP quote estimate, `CRC32-FNV` USB verification hash, bilingual EN/AR `-setup.txt`, and Excel CSV cut list |

---

## Workflow Pipeline

```mermaid
flowchart LR
  CAD["STEP / IGES / BREP\n(SolidWorks Export)"] --> OCCT["OpenCascade WASM\n(Offline Reader)"]
  UI["3D Tube Editor\n(Round / SHS / RHS)"] --> PLAN["5-Axis Toolpath\n& Kerf Engine"]
  OCCT --> PLAN
  PLAN --> SAFE["Safety Validator &\nDry-Run Gate"]
  SAFE --> SF["Starfire .cnc\n(M07 / M08)"]
  SAFE --> FS["FSCUT / CypCut .nc\n+ JSON Manifest"]
  SAFE --> DOC["EN / AR -setup.txt\n+ Excel CSV List"]
  STL["Your Machine .stl\nChuck / Jaw / Head"] --> SIM["Closed-Loop 3D\nSimulation"]
  SF --> SIM
  FS --> SIM
```

---

## Cutting Speed Reference (Mild Steel, O2, 1–6 kW)

Starting feedrates from IPG / Raycus fiber-laser tables (`src/engine/materials.mjs`). Confirm against your machine's cut chart on scrap before production runs.

```mermaid
xychart-beta
  title "Mild Steel (O2) Cut Speed (mm/min) vs. Wall Thickness (mm)"
  x-axis "Wall (mm)" ["1", "1.5", "2", "3", "4", "5", "6"]
  y-axis "Feedrate (mm/min)" 0 --> 11000
  line [9000, 6747, 5500, 3000, 2700, 2100, 1500]
  line [9000, 6890, 5700, 3200, 3000, 2600, 2500]
  line [9000, 7100, 6000, 3600, 3400, 3200, 2800]
  line [10000, 7417, 6000, 3800, 3400, 3200, 2800]
```

*(Series order top→bottom: `6 kW`, `3 kW`, `2 kW`, `1 kW`; `6 kW` and `3 kW` overlap at `4–6 mm`: `3400, 3200, 2800 mm/min`. Interactive Stainless 304 and Aluminium 6061 curves are inside [`docs/datasheet.html`](./docs/datasheet.html).)*

---

## 6 m Stock Bar Nesting & Exact Binary Footprint

<p align="center">
  <img src="./docs/assets/nesting-6m.svg" alt="6 m Egyptian stock bar nesting layout" width="100%" />
</p>

Why is the entire Android APK only **3.80 MiB** (and the PC zip **3.39 MiB**) when commercial desktop CAM suites take hundreds of megabytes? Because clean G-code math, validation, and nesting take only **~50 KB of code** — the real binary weight is the compressed **OpenCascade WASM** geometry reader (**85.8%** of the APK), while Android supplies the WebView engine and GPU drivers.

<p align="center">
  <img src="./docs/assets/payload-breakdown.svg" alt="Exact APK and PC bundle binary footprint" width="100%" />
</p>

---

## Verified Accuracy Snapshot

Independent Python 3D verification audited the exported G-code line-by-line back onto a `Ø60.3 mm` cylinder without using TubeCAM's own code:

- **Hole geometry (`Ø14.0 mm` @ `0.16 mm` kerf):** measured `R = 6.9206 mm` vs. `6.9200 mm` target (`0.6 µm` error).
- **45° miter plane:** measured `45.01°` plane angle with `0.0122 mm` max flatness deviation.
- **5-axis safety checks:** `0` tilted rapids, `0` laser-on rapids, paired M-codes, clean `B0.000` return before `M30`, and exact `CRC32-FNV` match with `-setup.txt`.
- **Live Android APK test:** cold launch `644–725 ms`, offline `ReadStepFile` parsed in `407 ms` with `0` CSP errors, and exact `.cnc` / `.nc` extensions preserved in `Downloads/TubeCAM/`.

---

## Egypt 6 m Shop-Floor Presets

| Preset | Controller | Laser | Mode | `travelX` | `chuckKeepOut` | Output |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `EG Light 2 kW (6 m)` | Starfire `SF-2100C` | `2 kW` | Vertical `B0` | `6000 mm` | `120 mm` | `.cnc` + `-setup.txt` |
| `EG Job Shop 3 kW (6 m)` | Starfire `SF-2200S` | `3 kW` | Miter bevel `B` | `6000 mm` | `150 mm` | `.cnc` + `-setup.txt` |
| `EG Heavy 6 kW (6 m)` | Starfire `SF-2300S` | `6 kW` | Miter bevel `B` | `6000 mm` | `200 mm` | `.cnc` + `-setup.txt` |
| `EG FSCUT/TubesT 3 kW` | FSCUT / CypCut | `3 kW` | Miter bevel `B` | `6000 mm` | `150 mm` | `.nc` + `-fscut.json` |

---

## Quick Start

### Android (On the Shop Floor)

Download the latest `tubecam-apk` artifact from **Actions → TubeCAM APK**, install it on Android 10+, and export `.cnc`, `.nc`, `-setup.txt`, or `tubecam-cut-list.csv` directly into `Downloads/TubeCAM/`.

### PC (Windows / macOS / Linux)

```bash
cd apps/tubecam
npm ci --include=optional --ignore-scripts
npm test
node build.mjs --with-occt
python3 -m http.server 8080 --directory dist
```

Open `http://127.0.0.1:8080/index.html` in Chrome or Edge. For command-line batch conversion from a SolidWorks `STEP` export:

```bash
node scripts/import-step.mjs your-part.step
```

---

## Release History (`main @ 07645593`)

| PR | Commit | Highlights | Tests | Status |
| :--- | :--- | :--- | :--- | :--- |
| #4 | `8301c6b2` | Starfire 5-axis core, 1–6 kW tables, safety validator, closed-loop playback, OpenCascade WASM, nesting & EGP quote | 99 | Merged |
| #5 | `7fc57453` | Android startup, Keystore & deferred PMREM fixes (folded into #6) | — | Superseded |
| #6 | `e6bdeb08` | Hardened Android APK shell, `appassets` WASM MIME, `--with-occt` CSP fix, MediaStore `.cnc` fix, live CDP verification | 99 | Merged |
| #7 | `7d4695ab` | Egypt 6 m presets, `20×20` / `50×25` / `60×30` sizes, bilingual EN/AR setup sheet, Excel CSV cut list | 100 | Merged |
| #8 | `aa68c359` | Dual controller (Starfire `.cnc` + FSCUT `.nc` + JSON manifest), `analytical-v1` physics, kernel & twin contracts | 101 | Merged |
| #9 | `6d5242c8` | Real offline Three.js `STLLoader` for digital-twin `meshSlots` (front/rear chuck, head, steady rest, enclosure) | 103 | Merged |
| #10 | `7c3a6534` | FSCUT explicit `G04` dwell gate & cross-gas `N2` vs `O2` pressure check | 105 | Merged |
| #11 | `ecf44d84` | Visual `SigmaTUBE SW x SolidWorks` assets, audit fixes & interactive `datasheet.html` | 105 | Merged |
| #12 | `b9fa5102` | `CHANGELOG.md`, `CONTRIBUTING.md`, `LICENSE`, `ARCHITECTURE.md`, `SKILL.md` & controller error wording fix | 105 | Merged |
| #13 | `07645593` | Badge-rich README & SigmaTUBE SW × SolidWorks Android/Web UI overhaul | 105 | Merged |

---

## Honest Scope & Mandatory Safety Note

- **Not included:** native SolidWorks `.sldprt` / `.sldasm` reading (export `STEP AP214/AP242` instead), a licensed Parasolid / ACIS kernel, CFD / FEA thermal physics, or proprietary binary `.zx` / `.lxds` files for Friendess.
- **Mandatory before cutting:** always run **one supervised, single-block dry run with the laser OFF at 25% feed override** using [`docs/STARFIRE_SHOP_FLOOR_CHECKLIST.md`](./docs/STARFIRE_SHOP_FLOOR_CHECKLIST.md) to confirm OEM M-codes, `G04` dwell unit, and `+B` / `-B` tilt direction.

---

## Frequently Asked Questions

**Can I open a SolidWorks part in TubeCAM?**
Yes — export it from SolidWorks as **`STEP AP214`** or **`AP242`** (`.step` / `.stp`) and open **Parts → Import STEP / IGES**. Proprietary `.sldprt` files are rejected honestly with instructions to export STEP.

**Does TubeCAM replace SigmaTUBE SW or TubesT?**
No. It covers the core daily tube-cutting workflow — parametric parts, STEP import, 5-axis toolpaths, bar nesting, simulation, and checked `.cnc`/`.nc` export — free, offline, and in ~4 MB, while staying transparent about commercial features it does not bundle.

**How do I see my real chuck spinning in 3D?**
Go to **Settings → Machine → Digital Twin STL Meshes → Front Chuck / Jaws → Load `.stl`** and pick any binary or ASCII `.stl` (up to 25 MB).

---

## Documentation & Project Map

| Resource | Purpose |
| :--- | :--- |
| [`docs/datasheet.html`](./docs/datasheet.html) | Interactive product datasheet, `1–6 kW` curve switcher & live energy-density calculator |
| [`docs/MATH_REFERENCE.md`](./docs/MATH_REFERENCE.md) | Full 5-axis geometry, feedrate, servo, thermal & checksum equations |
| [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) | Safety-gate state machine, module boundaries & offline/CSP constraints |
| [`docs/STARFIRE_SHOP_FLOOR_CHECKLIST.md`](./docs/STARFIRE_SHOP_FLOOR_CHECKLIST.md) | Mandatory first-article commissioning checklist for physical machines |
| [`docs/ar/README.md`](./docs/ar/README.md) | Arabic shop-floor overview & quick-start guide |
| [`skills/tubecam-cam/SKILL.md`](./skills/tubecam-cam/SKILL.md) | Reusable agent skill for automated coding, testing, and auditing workflows |
| [`CHANGELOG.md`](./CHANGELOG.md) · [`CONTRIBUTING.md`](./CONTRIBUTING.md) · [`LICENSE`](./LICENSE) | Release log, contributor safety rules & MIT License |

| Code Folder | Holds |
| :--- | :--- |
| `src/engine` | Geometry, toolpaths, 1–6 kW tables, OpenCascade adapter, Starfire / FSCUT posts, safety validator, physics, nesting & twin contracts |
| `src/view` | Three.js 3D viewport, tilting laser head, spark spray & offline `STLLoader` digital-twin loader |
| `src/state` | App state, storage migration/sanitization, undo/redo & Android `TubeHost` bridge |
| `src/ui` | Mobile-first 5-tab UI (`Tube`, `Cuts`, `Ask`, `Simulate`, `G-code`), 5-axis DRO, Egypt presets & STL pickers |
| `android` | Hardened Gradle / WebView APK shell serving `assets/` + `occt/` over `https://appassets.androidplatform.net/` |
