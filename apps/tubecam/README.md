# TubeCAM

Design tube parts in 3D and write the G-code for a 3-axis tube cutter: X along the tube, a rotary axis, and a floating plasma head.

Status: interface approved. The Android app in `android/` wraps the same single-file build. It has been built and linted but not yet run on a phone.

## Try it

```bash
npm install
node build.mjs --preview
```

Open `dist/preview.html`. It is a single file that works offline. Wide windows can switch between phone and tablet sizes.

### Android

Needs JDK 17, the Android SDK (platform 35) and Node, because the build runs `node build.mjs` first.

```bash
cd android
./gradlew assembleDebug    # app/build/outputs/apk/debug/app-debug.apk
```

GitHub builds the APK on every change to `apps/tubecam` on `main` and in pull requests: open Actions, then TubeCAM APK, the latest run, and download `tubecam-apk` under Artifacts.

Android 10 or later. Programs are saved to Downloads/TubeCAM. The API key is encrypted with a key held in the Android Keystore.

## What it does

- Round, square and rectangular tube in mild steel, stainless or aluminium.
- End cuts: straight, miter at any angle up to 75 degrees, or a saddle that fits another tube.
- Openings: round, slot, rectangle, polygon and branch holes, repeated along or around the tube.
- Requests in plain words. Common ones are read on the device; the rest go to the AI service you choose: OpenAI, Gemini, Anthropic, OpenRouter, Groq, Mistral, DeepSeek, a local server, or any other endpoint with an OpenAI-style API. Enter the endpoint and key, and the app fetches the model list, tests every model and keeps only those that answer, fastest first. A model that stops answering leaves the list, and a request moves on to the next model. Every change is shown on the tube before it is applied.
- A simulation of touch-off, pierce, cut and lift that plays the same steps the G-code is written from.
- G-code for GRBL 1.1, grblHAL and FluidNC, LinuxCNC with QtPlasmaC, and Mach3 or Mach4.

The torch stays upright, so an angle is cut by moving along and turning the tube together. On square and rectangular tube the edges lean near the corners, and the app says by how much.

Feed, kerf and pierce delay start from published 45 A air plasma figures and are estimates between them. Check them against your torch's cut chart, and dry run every new program with the torch off.

## Code

| Folder | Holds |
| --- | --- |
| `src/engine` | Geometry, toolpaths, checks and G-code. No screen code, covered by tests. |
| `src/view` | The 3D view |
| `src/assistant` | The on-device reader, the AI service client and its settings, and the operations both produce |
| `android` | The Android app: a WebView with `TubeHost` for storage, the encrypted key, files and HTTP |
| `src/state` | The current part, undo, saving, and what the device provides |
| `src/ui` | Screens and controls |

`npm test` runs the tests.
