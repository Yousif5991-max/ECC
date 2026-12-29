# TubeCAM

Design tube parts in 3D and write the G-code for a 3-axis tube cutter: X along the tube, a rotary axis, and a floating plasma head.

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
- Requests in plain words. Common ones are read on the device; the rest go to Claude with your own API key. Requests time out after 30 seconds, and you can stop them at any time. Every change is shown on the tube before it is applied.
- A simulation of touch-off, pierce, cut and lift that plays the same steps the G-code is written from.
- G-code for GRBL 1.1, grblHAL and FluidNC, LinuxCNC with QtPlasmaC, and Mach3 or Mach4.

The torch stays upright, so an angle is cut by moving along and turning the tube together. On square and rectangular tube the edges lean near the corners, and the app says by how much.

Feed, kerf and pierce delay start from published 45 A air plasma figures and are estimates between them. Check them against your torch's cut chart, and dry run every new program with the torch off.

## Code

| Folder | Holds |
| --- | --- |
| `src/engine` | Geometry, toolpaths, checks and G-code. No screen code, covered by tests. |
| `src/view` | The 3D view |
| `src/assistant` | The on-device reader, the Claude client, and the operations both produce |
| `src/state` | The current part, undo, saving, and what the device provides |
| `src/ui` | Screens and controls |

`npm test` runs the tests.
