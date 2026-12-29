![TubeCAM 5-Axis Fiber-Laser Tube CAM Banner](./docs/assets/banner.svg)

# TubeCAM — 5-Axis Fiber-Laser Tube & Pipe CAM

Offline 3D tube & pipe laser CAM for **Android** and **PC (Windows / macOS / Linux)**, engineered for **Starfire CNC** (`SF-2100C/S`, `SF-2200S`, `SF-2300S` → `.cnc`) and **FSCUT / CypCut** (`M03`/`M05` → `.nc` + open JSON cut-layer manifest) workflows — including **Egypt 6 m stock-bar presets**, **bilingual EN / AR setup sheets**, **OpenCascade WASM (`STEP` / `IGES` / `BREP`)**, and **STL digital-twin mesh slots**.

> **Interactive Datasheet:** Open [`docs/datasheet.html`](./docs/datasheet.html) locally in any browser for the interactive **SigmaTUBE SW × SolidWorks** styled product datasheet, live `1–6 kW` curve switcher, and `analytical-v1` energy-density calculator.

## + Architecture Pipeline

```mermaid
flowchart LR
  CAD["STEP / IGES / BREP\n(SolidWorks Export)"] --> OCCT["OpenCascade WASM\n(occt-import-js)"]
  UI["3D Parametric Editor\n(Round / SHS / RHS)"] --> PLAN["5-Axis Toolpath\n& Kerf Engine"]
  OCCT --> PLAN
  PLAN --> PHYS["analytical-v1\nHeat / Dross Risk"]
  PLAN --> SAFE["Safety Validator &\nDry-Run Interpreter"]
  SAFE --> SF["Starfire .cnc\n(M07/M08)"]
  SAFE --> FS["FSCUT / CypCut .nc\n+ JSON Manifest"]
  SAFE --> DOC["EN/AR -setup.txt\nCRC32-FNV + CSV"]
  STL["Binary / ASCII .stl\nChuck / Jaw / Head"] --> SIM["Closed-Loop 3D\nThree.js Simulation"]
  SF --> SIM
  FS --> SIM
```

## + Fiber-Laser Cutting Speed vs. Wall Thickness (Mild Steel, O2)

Real starting reference curves from `src/engine/materials.mjs` (`1–6 kW` IPG / Raycus tables):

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

*(Series order top→bottom: `6 kW`, `3 kW`, `2 kW`, `1 kW`; note `6 kW` and `3 kW` overlap at `4–6 mm`: `3400, 3200, 2800 mm/min`. Stainless 304 `N2` and Aluminium 6061 `N2` curves up to `80,000 mm/min` are interactive in `docs/datasheet.html`.)*

## + Core 5-Axis Kinematics & Safety Equations

**1. Miter Plane & Bevel Tilt (`B` axis)** — audited on `Ø60.3 mm` at `45°` → measured `45.01°`, max plane residual `0.0122 mm`:

$$X(\theta) = X_0 + R \sin(\theta)\tan(\alpha), \qquad B(\theta) = \pm\alpha \cos(\theta)$$

**2. Cylinder–Cylinder Saddle Branch Intersection** (mating radius $R_m$, tube radius $R_t$, offset $e$, angle $\phi$):

$$X(\theta) = \frac{\sqrt{R_m^2 - (R_t \sin\theta + e)^2}}{\sin(\phi)}$$

**3. Feedrate Compensation (`G93` Inverse-Time & `G94` Combined-Axis)** — matches `gcode.mjs` (`d` = surface arc length, `d_prog` = Euclidean word delta across emitted `X/Y/A/B/Z`):

$$F_{G93} = \frac{F_s}{d}\;[\text{min}^{-1}], \qquad F_{G94} = \frac{F_s \cdot \sqrt{\Delta X^2 + \Delta Y^2 + \Delta A_{\text{out}}^2 + \Delta B^2 + \Delta Z^2}}{d}$$

**4. Software Kerf Offset (`G40` active)** — audited `Ø14.0 mm` hole (`k = 0.16 mm`) → `R = 6.9206 mm` vs. `6.9200 mm` target (`0.6 µm` error):

$$\mathbf{p}_{\text{off}} = \mathbf{p} \pm \frac{k}{2}\,\hat{\mathbf{n}}$$

**5. Linear Heat Input & Wall Energy Density (`analytical-v1`, not CFD/FEA)**:

$$Q = \frac{1000 \cdot P_{\text{kW}} \cdot \eta}{F / 60}\;[\text{J/mm}], \qquad E_w = \frac{Q}{t}\;[\text{J/mm}^2]$$

**6. Tilted Nozzle Chuck Keep-Out Envelope** (forces `G0 Y0 B0` before `X/A` rapids):

$$X - r_h \lvert\sin(B)\rvert \ge X_{\text{chuck}}$$

**7. Trapezoidal Servo Move Time (`digital-twin.mjs`)**:

$$t = \begin{cases} \frac{2v}{a} + \frac{d - v^2/a}{v}, & d \ge \frac{v^2}{a} \\ 2\sqrt{\frac{d}{a}}, & d < \frac{v^2}{a} \end{cases}$$

**8. USB File Integrity Checksum (`CRC32-FNV-1a`, seed `0x811C9DC5`)**:

$$h_i = \left((h_{i-1} \oplus b_i) \times \text{0x01000193}\right) \bmod 2^{32}$$

## + 6 m Stock Bar Nesting & Exact Binary Footprint

![6 m Egyptian stock bar nesting layout](./docs/assets/nesting-6m.svg)

![Exact APK and PC bundle binary footprint](./docs/assets/payload-breakdown.svg)

## + Supported Controllers & Egypt 6 m Presets

| Preset | Controller | Laser | Mode | `travelX` | `chuckKeepOut` | Output |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `EG Light 2 kW (6 m)` | Starfire `SF-2100C` | `2 kW` | Vertical `B0` | `6000 mm` | `120 mm` | `.cnc` + `-setup.txt` |
| `EG Job Shop 3 kW (6 m)` | Starfire `SF-2200S` | `3 kW` | Miter bevel `B` | `6000 mm` | `150 mm` | `.cnc` + `-setup.txt` |
| `EG Heavy 6 kW (6 m)` | Starfire `SF-2300S` | `6 kW` | Miter bevel `B` | `6000 mm` | `200 mm` | `.cnc` + `-setup.txt` |
| `EG FSCUT/TubesT 3 kW` | FSCUT / CypCut | `3 kW` | Miter bevel `B` | `6000 mm` | `150 mm` | `.nc` + `-fscut.json` |

## + Release History (`main @ 7c3a6534`)

| PR | Commit | Highlights | Tests | Status |
| :--- | :--- | :--- | :--- | :--- |
| #4 | `8301c6b2` | Starfire 5-axis core, 1–6 kW tables, safety validator, closed-loop playback, OpenCascade WASM, nesting & EGP quote | 99 | Merged |
| #5 | `7fc57453` | Android startup, Keystore & deferred PMREM fixes (folded into #6) | — | Superseded |
| #6 | `e6bdeb08` | Hardened Android APK shell, `appassets` WASM MIME, `--with-occt` CSP fix, MediaStore `.cnc` fix, live CDP verification | 99 | Merged |
| #7 | `7d4695ab` | Egypt 6 m presets, `20×20` / `50×25` / `60×30` sizes, bilingual EN/AR setup sheet, Excel CSV cut list | 100 | Merged |
| #8 | `aa68c359` | Dual controller (Starfire `.cnc` + FSCUT `.nc` + JSON manifest), `analytical-v1` physics, kernel & twin contracts | 101 | Merged |
| #9 | `6d5242c8` | Real offline Three.js `STLLoader` for digital-twin `meshSlots` (front/rear chuck, head, steady rest, enclosure) | 103 | Merged |
| #10 | `7c3a6534` | FSCUT explicit `G04` dwell gate & cross-gas `N2` vs `O2` pressure check | 105 | Merged |
| #11 | `ecf44d84` | Visual `SigmaTUBE SW x SolidWorks` README, vector SVGs, KaTeX equations & interactive `datasheet.html` | 105 | Merged |

## + Quick Start (PC & Android)

```bash
cd apps/tubecam
npm ci --include=optional
npm test
node build.mjs --with-occt
```

- **PC (offline):** serve `dist/` locally (e.g. `python3 -m http.server 8080 --directory dist`) and open `http://127.0.0.1:8080/index.html`.
- **CLI batch (`STEP` → `.cnc` + `-setup.txt`):** `node scripts/import-step.mjs your-part.step`.
- **Android APK:** built automatically by `.github/workflows/tubecam-apk.yml` (**Actions → TubeCAM APK → Artifacts**).

## + Honest Scope & Shop-Floor Safety

- **Included today:** `occt-wasm` (`STEP` / `IGES` / `BREP`), Starfire `.cnc`, FSCUT `.nc` + open JSON manifest, closed-loop playback, `analytical-v1` energy-density/dross estimator, and binary/ASCII `.stl` digital-twin slots.
- **Not included:** native SolidWorks `.sldprt` / `.sldasm` import, licensed Parasolid kernel, CFD/FEA thermal solvers, or proprietary binary `.zx` / `.lxds` formats.
- **Mandatory before cutting:** always run **one supervised single-block, laser-OFF dry run at 25% feed override** using [`docs/STARFIRE_SHOP_FLOOR_CHECKLIST.md`](./docs/STARFIRE_SHOP_FLOOR_CHECKLIST.md) to confirm OEM M-codes, `G04` dwell unit, and `+B`/`-B` tilt direction.

## + Code Layout

| Folder | Holds |
| :--- | :--- |
| `src/engine` | Geometry, 5-axis toolpaths, 1–6 kW tables, OpenCascade adapter, Starfire/FSCUT posts, safety validator, physics, nesting & twin specs |
| `src/view` | Three.js 3D viewport, tilting laser head, spark particles, and offline `STLLoader` digital-twin loader |
| `src/state` | App state, storage migration/sanitization, undo/redo, and Android `TubeHost` bridge |
| `src/ui` | Mobile-first 5-tab UI (`Tube`, `Cuts`, `Ask`, `Simulate`, `G-code`), 5-axis DRO, Egypt presets & STL pickers |
| `android` | Hardened Gradle/WebView APK shell serving local `assets/` + `occt/` over `https://appassets.androidplatform.net/` |
| `docs` | Interactive [`datasheet.html`](./docs/datasheet.html), [`ARCHITECTURE.md`](./docs/ARCHITECTURE.md), [`STARFIRE_SHOP_FLOOR_CHECKLIST.md`](./docs/STARFIRE_SHOP_FLOOR_CHECKLIST.md), and SVG assets |
| `skills` | Reusable agent skill: [`skills/tubecam-cam/SKILL.md`](./skills/tubecam-cam/SKILL.md) |

## + Governance & Resources

- [`CHANGELOG.md`](./CHANGELOG.md) — release history & verified commit log
- [`CONTRIBUTING.md`](./CONTRIBUTING.md) — local setup, safety rules & adding new controller profiles
- [`LICENSE`](./LICENSE) — MIT License
- [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) — safety-gate state machine & extension contracts
- [`skills/tubecam-cam/SKILL.md`](./skills/tubecam-cam/SKILL.md) — agent skill for automated coding/audit workflows
