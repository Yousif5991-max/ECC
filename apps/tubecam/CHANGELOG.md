# Changelog

All notable changes to **TubeCAM** (`apps/tubecam`) are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Fixed

- Updated fallback controller error message in `src/engine/safety.mjs` to name both `starfire` and `fscut`.

### Added

- Flagship repository documentation (`CHANGELOG.md`, `CONTRIBUTING.md`, `LICENSE`, `docs/ARCHITECTURE.md`).
- Reusable agent skill at `skills/tubecam-cam/SKILL.md` documenting CLI commands, safety gates, dual-controller rules, and Android WebView WASM constraints.

## [0.1.0] — 2026-12-29 (`main @ 7c3a6534`)

### Added

- **PR #11 (`ecf44d84`):** Visual `SigmaTUBE SW x SolidWorks` inspired `README.md`, vector assets (`banner.svg`, `nesting-6m.svg`, `payload-breakdown.svg`), Mermaid pipeline & cutting-speed charts, 8 KaTeX equations verified against source code, and standalone interactive `docs/datasheet.html`.
- **PR #9 (`6d5242c8`):** Real offline Three.js `STLLoader` for digital-twin `meshSlots` (`frontChuck`, `rearChuck`, `head`, `steadyRest`, `enclosure`) with exact bounding boxes, rotating chuck attachment, 25 MB safety cap, and Settings UI pickers.
- **PR #8 (`aa68c359`):** Dual-controller support (**Starfire `.cnc`** + **FSCUT / CypCut `.nc`** + open `tubecam.fscut.job/v1` JSON manifest), `analytical-v1` laser heat-input / dross / pierce risk estimator (`src/engine/process-physics.mjs`), pluggable CAD kernel contract (`src/engine/kernel-contract.mjs`), and machine digital-twin spec (`src/engine/digital-twin.mjs`).
- **PR #7 (`7d4695ab`):** Egypt 6 m shop-floor presets (`EG Light 2 kW`, `EG Job Shop 3 kW`, `EG Heavy 6 kW`), `20x20` / `50x25` / `60x30` structural sizes, bilingual EN / AR safety checklist in `-setup.txt`, and RFC-4180 Excel CSV cut-list export.
- **PR #6 (`e6bdeb08`):** Hardened Android APK shell (`MainActivity.java` serving local assets over `https://appassets.androidplatform.net/` with `application/wasm` MIME and traversal guard, `SecretBox.java`, `TubeHost.java` MediaStore `.cnc` extension fix, `--with-occt` CSP fix for Emscripten `embind`, deferred PMREM init, and `.github/workflows/tubecam-apk.yml`).
- **PR #4 (`8301c6b2`):** Starfire 5-axis fiber-laser engine (`SF-2100C/S`, `SF-2200S`, `SF-2300S`), 1–6 kW IPG/Raycus cutting tables, deterministic safety validator & dry-run interpreter, closed-loop `.cnc` playback, offline OpenCascade WASM (`occt-import-js@0.0.23`), 1D FFD bar nesting, EGP quoting, and `CRC32-FNV` setup sheet checksums.
- **PR #1:** Initial TubeCAM 3D tube design and G-code app directory.

### Fixed

- **PR #10:** Prevented dropping explicit `G04` pierce dwell when switching from Starfire `internal` dwell to `fscut`, and stopped comparing `N2` pressure against an `O2` table baseline (`drossRisk: 'unknown'` with explicit hint).
