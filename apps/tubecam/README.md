# TubeCAM

Design tube parts in 3D and write G-code for a 5-axis Fiber Laser tube cutter: X/Y/Z linear head (with B ±45° bevel axis at B0 vertical in PR #1), fixed rotary chuck (A/B/C/Y), and capacitive height following.

Status: the interface is ready for review. There is no APK yet; the Android shell comes after the interface is approved.

## Try it

```bash
npm install
node build.mjs --preview
```

Open `dist/preview.html`. It is a single file that works offline. Wide windows can switch between phone and tablet sizes.

## What it does

- Round, square and rectangular tube in mild steel, stainless or aluminium.
- End cuts: straight, miter at any angle up to 75 degrees, or a saddle that fits another tube.
- Openings: round, slot, rectangle, polygon and branch holes, repeated along or around the tube.
- Requests in plain words. Common ones are read on the device; the rest go to Claude with your own API key. Every change is shown on the tube before it is applied.
- Interactive 3D Fiber Laser simulation (unrestricted zoom, orbit/pan, Follow/Macro/Machine camera presets, PBR steel reflections, dynamic sparks, cooling molten kerf trail, and falling offcuts) driven from the exact same steps as the G-code.
- G-code for CypTube / FSCUT, Siemens 840D (`.mpf`), Fanuc 31i / 0i, Beckhoff TwinCAT CNC, grblHAL / FluidNC, GRBL 1.1, LinuxCNC, and Mach3 / Mach4.

Verified 1–6 kW fiber laser cutting tables (IPG / Raycus starting parameters) provide feed, kerf, pierce delay, assist gas (N2 / O2 / Air), pressure, and focus notes. Confirm against your machine's cut chart and dry run every new program with the laser disabled.

## Code

| Folder | Holds |
| --- | --- |
| `src/engine` | Geometry, toolpaths, checks and G-code. No screen code, covered by tests. |
| `src/view` | The 3D view |
| `src/assistant` | The on-device reader, the Claude client, and the operations both produce |
| `src/state` | The current part, undo, saving, and what the device provides |
| `src/ui` | Screens and controls |

`npm test` runs the tests.
