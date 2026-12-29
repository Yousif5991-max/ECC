# Contributing to TubeCAM

Thank you for contributing to **TubeCAM** (`apps/tubecam`). Because this app outputs G-code for real 5-axis fiber-laser machinery, correctness and honest scope matter more than feature volume.

## Local Development

```bash
cd apps/tubecam
npm ci --include=optional --ignore-scripts
npm test
node build.mjs --with-occt
```

- **Tests:** `npm test` must pass 100% (currently `105/105`, including OpenCascade WASM and STL digital-twin tests).
- **Build:** Verify both standalone (`node build.mjs`) and OCCT (`node build.mjs --with-occt`) bundles stay offline and keep CSP strict (`'unsafe-eval'` only when `--with-occt` is enabled for Emscripten `embind`).
- **Lint:** Zero ESLint errors (`no-control-regex`, `no-unused-vars`), clean `markdownlint` (blank lines around headings, tables, lists, and code blocks), and no lifecycle scripts in CI (`npm ci --include=optional --ignore-scripts`).

## Safety Rules for Code Changes

- Never bypass `validateBeforeEmit()` or `dryRunProgram()` before copying, saving, or exporting G-code.
- Every new controller profile must define paired laser ON/OFF M-codes, allowed rotary axes, explicit pierce dwell handling, and unit tests proving invalid states are rejected.
- Never claim physical laser safety, native `.sldprt` import, licensed Parasolid support, CFD/FEA thermal physics, or proprietary binary `.zx`/`.lxds` output.
- Do not modify unrelated upstream files outside `apps/tubecam/` (and `.github/workflows/tubecam-apk.yml`).

## Adding a Controller Profile

1. Add the controller entry to `CONTROLLERS` in `src/engine/defaults.mjs`.
2. Add explicit dwell / M-code / modal checks in `src/engine/safety.mjs`.
3. Add a preset or UI option in `src/ui/settings.mjs` and `src/ui/gcode-panel.mjs`.
4. Add unit + negative tests covering valid emit, missing dwell, unpaired M-codes, and invalid bounds.
5. Verify output against a supervised single-block **laser-OFF dry run at 25% feed** using `docs/STARFIRE_SHOP_FLOOR_CHECKLIST.md`.
