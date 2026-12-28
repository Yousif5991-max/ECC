/** The 3D viewport: finished part, toolpaths, realistic interactive simulation and flat pattern. */

/* global document, requestAnimationFrame, cancelAnimationFrame */

import {
  ACESFilmicToneMapping, BufferAttribute, BufferGeometry, BoxGeometry, CanvasTexture, CylinderGeometry,
  DirectionalLight, Group, MOUSE, Mesh, MeshBasicMaterial, MeshStandardMaterial, PCFShadowMap,
  PerspectiveCamera, PlaneGeometry, Points, PointsMaterial, Raycaster, Scene, TOUCH, Vector2, Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { surfaceTable, placeOnSurface, wrapS } from '../engine/profile.mjs';
import { buildTubeMesh, buildSlugMesh } from '../engine/mesh.mjs';
import { sampleSteps } from '../engine/program.mjs';
import { applyFinish, cutMaterial, innerMaterial, MAX_DYE, outerMaterial, studioLight } from './steel.mjs';
import { SurfaceLines, SurfaceMesh, toSegments } from './surface.mjs';
import { createSparkSystem, createTorch } from './torch.mjs';

const RAD = Math.PI / 180;
const STOCK = 16;
const COOL_SECONDS = 2.2;
const heading = (turn, tilt) => new Vector3(
  Math.sin(turn * RAD) * Math.cos(tilt * RAD), Math.sin(tilt * RAD), Math.cos(turn * RAD) * Math.cos(tilt * RAD));
const FROM_ABOVE = new Vector3(0, 1, 0.0005).normalize();
const INK = 0x1a2420;
const ARC = 0xf0561d;

export const CAMERA_MODES = ['free', 'follow', 'macro', 'machine'];

export function clampZoomDistance(distance, minDistance, maxDistance) {
  if (!Number.isFinite(distance) || distance <= 0) return minDistance;
  return Math.min(maxDistance, Math.max(minDistance, distance));
}

const ease = t => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const calm = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

function discTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return new CanvasTexture(canvas);
  ctx.beginPath();
  ctx.arc(32, 32, 28, 0, Math.PI * 2);
  ctx.fillStyle = '#fff';
  ctx.fill();
  return new CanvasTexture(canvas);
}

function shadowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return new CanvasTexture(canvas);
  ctx.scale(1, 0.25);
  const g = ctx.createRadialGradient(128, 128, 20, 128, 128, 126);
  g.addColorStop(0, 'rgba(12,20,16,0.55)');
  g.addColorStop(0.6, 'rgba(12,20,16,0.2)');
  g.addColorStop(1, 'rgba(12,20,16,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  return new CanvasTexture(canvas);
}

/** Colour of the molten kerf behind the beam/arc: white-hot -> gold -> orange -> cherry -> temper -> dark charred steel. */
const HEAT = [
  [0, 1.0, 0.99, 0.92],
  [0.14, 1.0, 0.78, 0.28],
  [0.42, 0.96, 0.36, 0.08],
  [0.9, 0.65, 0.14, 0.08],
  [1.45, 0.32, 0.15, 0.34],
  [2.2, 0.05, 0.06, 0.07],
];

export function sampleHeatColor(ageSeconds, out = [0, 0, 0]) {
  const age = Math.max(0, Number.isFinite(ageSeconds) ? ageSeconds : COOL_SECONDS);
  for (let i = 1; i < HEAT.length; i++) {
    if (age <= HEAT[i][0]) {
      const a = HEAT[i - 1];
      const b = HEAT[i];
      const t = (age - a[0]) / (b[0] - a[0]);
      for (let k = 0; k < 3; k++) out[k] = a[k + 1] + (b[k + 1] - a[k + 1]) * t;
      return out;
    }
  }
  const last = HEAT[HEAT.length - 1];
  out[0] = last[1];
  out[1] = last[2];
  out[2] = last[3];
  return out;
}

export class TubeView {
  constructor(canvas, { onPick, onDrag, onFrame } = {}) {
    this.canvas = canvas;
    this.handlers = { onPick, onDrag, onFrame };
    this.renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.setClearColor(0, 0);

    this.scene = new Scene();
    this.envTexture = studioLight(this.renderer);
    this.scene.environment = this.envTexture;

    this.sun = new DirectionalLight(0xfffaf2, 1.15);
    this.sun.position.set(120, 320, 220);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.04;
    this.scene.add(this.sun);

    const rim = new DirectionalLight(0xdbeafe, 0.48);
    rim.position.set(-160, 140, -240);
    this.scene.add(rim);

    // Near plane at 0.5 mm allows macro close-ups right on the cutting nozzle without clipping.
    this.camera = new PerspectiveCamera(26, 1, 0.5, 25000);

    const { material, uniforms } = outerMaterial();
    this.materials = { outer: material, inner: innerMaterial(), cut: cutMaterial() };
    this.uniforms = uniforms;

    this.rotor = new Group();
    this.scene.add(this.rotor);
    this.part = this.#tubeGroup();
    this.remnant = this.#tubeGroup();
    this.pick = new SurfaceMesh(new MeshBasicMaterial());
    this.pick.visible = false;
    this.edges = new SurfaceLines({ color: INK, width: 1.5, lift: 0.12 });
    this.chosen = new SurfaceLines({ color: 0xffffff, width: 3, lift: 0.3 });
    this.paths = new SurfaceLines({ color: ARC, width: 2.4, lift: 0.4 });
    this.pierces = new Points(new BufferGeometry(), new PointsMaterial({
      color: ARC, size: 7, sizeAttenuation: false, map: discTexture(), alphaTest: 0.5, transparent: true,
    }));
    this.pierces.frustumCulled = false;
    this.rotor.add(this.part.group, this.remnant.group, this.pick, this.edges, this.chosen, this.paths, this.pierces);

    this.simLines = [];
    this.falling = [];
    this.torch = createTorch();
    this.torch.visible = false;
    this.scene.add(this.torch);

    this.sparks = createSparkSystem(420);
    this.sparks.points.visible = false;
    this.scene.add(this.sparks.points);

    this.chuck = this.#buildChuck();
    this.rotor.add(this.chuck);

    this.bed = this.#buildBed();
    this.scene.add(this.bed);

    this.mate = new Mesh(new CylinderGeometry(1, 1, 1, 72, 1, true), new MeshStandardMaterial({
      color: 0x5f7069, metalness: 0.1, roughness: 0.8, transparent: true, opacity: 0.2, depthWrite: false,
    }));
    this.mate.visible = false;
    this.scene.add(this.mate);

    this.shadow = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false }));
    this.shadow.rotation.x = -Math.PI / 2;
    this.scene.add(this.shadow);

    this.look = { mode: 'part', marked: [], editing: null, flat: false };
    this.camMode = 'free';
    this.unroll = 0;
    this.time = 0;
    this.done = null;
    this.tween = null;
    this.queued = 0;
    this.lastTick = 0;
    this.simActiveTorch = false;
    this.simPiercing = false;

    // Registered before the orbit controls so a drag on a cut can claim the touch.
    this.pointer = null;
    this.raycaster = new Raycaster();
    canvas.addEventListener('pointerdown', this.#down);
    canvas.addEventListener('pointermove', this.#move);
    canvas.addEventListener('pointerup', this.#up);
    canvas.addEventListener('pointercancel', this.#up);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.1;
    this.controls.enableZoom = true;
    this.controls.enablePan = true;
    this.controls.zoomSpeed = 1.15;
    this.controls.addEventListener('change', this.#invalidate);
    this.controls.addEventListener('start', () => { this.tween = null; });
  }

  #tubeGroup() {
    const group = new Group();
    const outer = new SurfaceMesh(this.materials.outer);
    const inner = new SurfaceMesh(this.materials.inner, true);
    const walls = new SurfaceMesh(this.materials.cut);
    outer.castShadow = true;
    outer.receiveShadow = true;
    group.add(outer, inner, walls);
    return { group, outer, inner, walls };
  }

  #fill(target, mesh) {
    target.outer.setData(mesh.outer);
    target.inner.setData(mesh.inner);
    target.walls.setData(mesh.walls);
    this.#placeGroup(target);
  }

  #placeGroup(target) {
    for (const key of ['outer', 'inner', 'walls']) target[key].place(this.table, this.middle);
  }

  /** Detailed 3-jaw self-centering rotary chuck with stepped hard jaws and spindle flange. */
  #buildChuck() {
    const group = new Group();
    const bodyMat = new MeshStandardMaterial({ color: 0x3b4448, metalness: 0.72, roughness: 0.42 });
    const faceMat = new MeshStandardMaterial({ color: 0x6c777c, metalness: 0.86, roughness: 0.28 });
    const jawMat = new MeshStandardMaterial({ color: 0x9aa4a8, metalness: 0.9, roughness: 0.3 });

    const disc = new Mesh(new CylinderGeometry(1, 1, 1, 72), bodyMat);
    disc.rotation.z = Math.PI / 2;
    disc.castShadow = true;
    disc.receiveShadow = true;
    group.add(disc);

    const flange = new Mesh(new CylinderGeometry(1.16, 1.16, 0.38, 72), faceMat);
    flange.rotation.z = Math.PI / 2;
    group.add(flange);

    const faceRing = new Mesh(new CylinderGeometry(0.92, 0.92, 0.14, 72), faceMat);
    faceRing.rotation.z = Math.PI / 2;
    group.add(faceRing);

    const jaws = [0, 1, 2].map(i => {
      const arm = new Group();
      const jaw = new Mesh(new BoxGeometry(1, 1, 1), jawMat);
      jaw.castShadow = true;
      const step = new Mesh(new BoxGeometry(0.55, 0.55, 0.82), bodyMat);
      step.position.set(0, -0.35, 0);
      jaw.add(step);
      arm.add(jaw);
      arm.rotation.x = (i * 2 * Math.PI) / 3 + 0.3;
      group.add(arm);
      return jaw;
    });
    group.visible = false;
    group.userData = { disc, flange, faceRing, jaws };
    return group;
  }

  /** Machine bed rail & V-roller tube supports shown during simulation. */
  #buildBed() {
    const group = new Group();
    const bedMat = new MeshStandardMaterial({ color: 0x262e32, metalness: 0.5, roughness: 0.62 });
    const rollerMat = new MeshStandardMaterial({ color: 0x8d999e, metalness: 0.88, roughness: 0.28 });

    const rail = new Mesh(new BoxGeometry(1, 10, 1), bedMat);
    rail.receiveShadow = true;
    group.add(rail);

    const supports = [-0.28, 0.28].map(() => {
      const s = new Group();
      const base = new Mesh(new BoxGeometry(16, 12, 1), bedMat);
      base.receiveShadow = true;
      const rL = new Mesh(new CylinderGeometry(6, 6, 14, 24), rollerMat);
      rL.rotation.z = Math.PI / 2;
      rL.rotation.y = Math.PI / 2;
      rL.castShadow = true;
      const rR = rL.clone();
      s.add(base, rL, rR);
      s.userData = { base, rL, rR };
      group.add(s);
      return s;
    });

    group.visible = false;
    group.userData = { rail, supports };
    return group;
  }

  setPlan(plan, { refit = false } = {}) {
    const first = !this.plan;
    const resized = first || plan.profile.perimeter !== this.plan.profile.perimeter
      || plan.job.tube.length !== this.plan.job.tube.length;
    this.plan = plan;
    this.middle = plan.job.tube.length / 2;
    this.table = surfaceTable(plan.profile, this.unroll);
    this.uniforms.uPerimeter.value = plan.profile.perimeter;
    applyFinish(plan.job.tube.material, this.materials.outer, this.uniforms, this.materials.inner);
    this.torch.setProcessKind(plan.machine.processKind);

    const openings = plan.cuts.filter(c => c.kind === 'opening' && !c.error);
    this.pick.setData(buildTubeMesh(plan.profile, plan.ends.left.at, plan.ends.right.at).outer);
    this.pick.place(this.table, this.middle);
    this.finished = buildTubeMesh(plan.profile, plan.ends.left.at, plan.ends.right.at, openings.map(c => c.contour));

    const good = plan.cuts.filter(c => !c.error);
    this.paths.setSegments(good.flatMap(c => toSegments(plan.profile, c.path)));
    this.pierces.userData.points = good.map(c => ({ s: wrapS(plan.profile, c.path[0].s), x: c.path[0].x }));
    this.pierces.geometry.dispose();
    this.pierces.geometry = new BufferGeometry();
    this.pierces.geometry.setAttribute('position', new BufferAttribute(new Float32Array(good.length * 3), 3));
    this.simulated = null;

    const height = plan.profile.maxRadius;
    const len = plan.job.tube.length;
    this.shadow.position.y = -height - 18;
    this.shadow.scale.set(len * 1.25, height * 6, 1);

    // Fit directional shadow frustum to the tube
    const span = Math.max(len * 0.8, height * 6, 220);
    this.sun.shadow.camera.left = -span;
    this.sun.shadow.camera.right = span;
    this.sun.shadow.camera.top = span;
    this.sun.shadow.camera.bottom = -span;
    this.sun.shadow.camera.near = 20;
    this.sun.shadow.camera.far = span * 6;
    this.sun.shadow.camera.updateProjectionMatrix();

    // Scale 3-jaw chuck
    const { disc, flange, faceRing, jaws } = this.chuck.userData;
    const side = plan.machine.chuck === 'right' ? 1 : -1;
    const grip = side * (this.middle + STOCK + 40);
    disc.scale.set(height * 2.05, 28, height * 2.05);
    disc.position.x = grip + side * 28;
    flange.scale.set(height * 2.05, 28, height * 2.05);
    flange.position.x = grip + side * 44;
    faceRing.scale.set(height * 2.05, 28, height * 2.05);
    faceRing.position.x = grip + side * 14;
    for (const jaw of jaws) {
      jaw.scale.set(32, height * 0.82, height * 0.56);
      jaw.position.set(grip, height * 1.38, 0);
    }

    // Scale machine bed & V-rollers under the tube
    const { rail, supports } = this.bed.userData;
    const railY = -height - 24;
    rail.scale.set(len + 180, 1, Math.max(44, height * 1.6));
    rail.position.set(0, railY, 0);
    supports.forEach((s, idx) => {
      const { base, rL, rR } = s.userData;
      const sx = (idx === 0 ? -0.26 : 0.26) * len;
      s.position.set(sx, 0, 0);
      base.scale.set(1, 1, Math.max(48, height * 1.7));
      base.position.set(0, railY + 8, 0);
      const spread = Math.max(12, height * 0.72);
      const ry = -height - 7;
      rL.position.set(0, ry, -spread);
      rR.position.set(0, ry, spread);
    });

    this.setLook(this.look, true);
    if (refit || resized) this.fit(!first);
    this.#invalidate();
  }

  /** marked: cuts to dye. editing: the one opening that can be dragged. */
  setLook(look, force = false) {
    const was = this.look;
    this.look = { ...was, ...look };
    if (!this.plan) return;
    const { mode, flat } = this.look;
    if (force || mode !== was.mode) {
      this.done = null;
      if (mode === 'sim' && this.simulated !== this.plan) this.#prepareSimulation();
      if (mode === 'sim') {
        this.setTime(this.time, true);
      } else {
        this.sparks.clear();
        this.simActiveTorch = false;
        this.simPiercing = false;
        this.#fill(this.part, this.finished);
        this.part.group.position.x = 0;
        this.rotor.rotation.x = 0;
      }
      const sim = mode === 'sim';
      this.torch.visible = sim;
      this.sparks.points.visible = sim;
      this.chuck.visible = sim && this.unroll < 0.01;
      this.bed.visible = sim && this.unroll < 0.01;
      this.remnant.group.visible = sim && this.remnant.group.visible;
      for (const line of this.simLines) line.visible = sim && line.visible;
      this.paths.visible = mode === 'paths' && this.paths.segments.length > 0;
      this.pierces.visible = mode === 'paths';
    }
    this.#outline();
    this.#dye();
    this.#showMate();
    if (flat !== was.flat || (mode === 'sim') !== (was.mode === 'sim')) this.fit(true);
    this.#replaceSurfaces();
    this.#invalidate();
  }

  /** Switch interactive camera preset during simulation ('free' | 'follow' | 'macro' | 'machine'). */
  setCameraMode(mode) {
    if (!CAMERA_MODES.includes(mode) || !this.plan || !this.width) return;
    if (mode === 'machine') {
      this.camMode = 'free';
      this.fit(true);
      return;
    }
    this.camMode = mode;
    if (mode === 'macro' && this.look.mode === 'sim' && !this.look.flat) {
      const target = this.torch.position.clone();
      const dir = heading(34, 24);
      const distance = Math.max(26, Math.min(54, this.plan.profile.maxRadius * 1.45));
      this.#go({ dir, target, distance, unroll: 0 }, true);
    } else if (mode === 'follow' && this.look.mode === 'sim' && !this.look.flat) {
      const target = this.torch.position.clone();
      const offset = this.camera.position.clone().sub(this.controls.target);
      const distance = clampZoomDistance(offset.length(), this.controls.minDistance, this.controls.maxDistance);
      this.#go({ dir: offset.normalize(), target, distance, unroll: 0 }, true);
    }
    this.#invalidate();
  }

  /** Smoothly zoom camera in (< 1) or out (> 1) while preserving user orbit/pan freedom. */
  zoomBy(factor = 0.75) {
    if (!this.plan || !this.width || !Number.isFinite(factor) || factor <= 0) return;
    const offset = this.camera.position.clone().sub(this.controls.target);
    const current = offset.length();
    if (current < 1e-4) return;
    const next = clampZoomDistance(current * factor, this.controls.minDistance, this.controls.maxDistance);
    this.#go({ dir: offset.normalize(), target: this.controls.target.clone(), distance: next, unroll: this.unroll }, true);
  }

  #outline() {
    const { cuts, profile } = this.plan;
    const { mode, marked } = this.look;
    const loops = keep => (mode === 'sim' ? [] : cuts.filter(c => !c.error && keep(c)).flatMap(c =>
      toSegments(profile, c.kind === 'end' ? c.contour : [...c.contour, c.contour[0]])));
    this.edges.setSegments(loops(c => !marked.includes(c.source)));
    this.chosen.setSegments(loops(c => marked.includes(c.source)));
  }

  /** Brushes dye round each marked cut, or one patch per source when there are many copies. */
  #dye() {
    const { cuts, profile, ends, job } = this.plan;
    const own = this.look.mode === 'sim' ? [] : cuts.filter(c => !c.error && this.look.marked.includes(c.source));
    const groups = own.length <= MAX_DYE ? own.map(c => [c]) : this.look.marked.map(source => own.filter(c => c.source === source));
    const patches = groups.filter(g => g.length).slice(0, MAX_DYE);
    patches.forEach((group, i) => {
      const [first] = group;
      let x0 = Infinity;
      let x1 = -Infinity;
      let half = profile.perimeter;
      let mid = 0;
      if (first.kind === 'end') {
        const reach = Math.max(14, Math.min(24, job.tube.length * 0.07));
        if (first.source === 'left') [x0, x1] = [-5, ends.left.depth.max + reach];
        else [x0, x1] = [job.tube.length - ends.right.depth.max - reach, job.tube.length + 5];
      } else {
        mid = first.centre.s;
        half = 0;
        for (const p of group.flatMap(c => c.contour)) {
          x0 = Math.min(x0, p.x - 8);
          x1 = Math.max(x1, p.x + 8);
          half = Math.max(half, Math.abs(wrapS(profile, p.s - mid)) + 8);
        }
      }
      this.uniforms.uDyeBoxes.value[i].set(mid, (x0 + x1) / 2, half, (x1 - x0) / 2);
    });
    this.uniforms.uDyeCount.value = patches.length;
  }

  /** Ghost of the tube a saddle sits on. */
  #showMate() {
    const [selected] = this.look.marked.length === 1 ? this.look.marked : [];
    const end = selected === 'left' || selected === 'right' ? this.plan.job[selected] : null;
    const depth = end && this.plan.ends[selected].depth;
    const show = end?.type === 'saddle' && depth.max > 0 && this.look.mode === 'part' && this.unroll < 0.01;
    this.mate.visible = Boolean(show);
    if (!show) return;
    const { length } = this.plan.job.tube;
    const side = selected === 'left' ? 1 : -1;
    const turn = end.turn * RAD;
    const lean = end.angle * RAD;
    const along = { y: Math.sin(turn), z: Math.cos(turn) };
    const across = { y: Math.cos(turn), z: -Math.sin(turn) };
    const x = selected === 'left' ? -depth.shift : length + depth.shift;
    this.mate.position.set(x - this.middle, across.z * end.offset, -across.y * end.offset);
    const axis = new Vector3(side * Math.cos(lean), along.z * Math.sin(lean), -along.y * Math.sin(lean));
    this.mate.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), axis.normalize());
    const r = end.mate / 2;
    this.mate.scale.set(r, Math.max(this.plan.profile.maxRadius, r) * 4.2, r);
  }

  #prepareSimulation() {
    this.simulated = this.plan;
    const good = this.plan.cuts.filter(c => !c.error);
    for (const line of this.simLines) {
      this.rotor.remove(line);
      line.dispose();
    }
    this.#clearFalling();
    this.sparks.clear();
    const { steps, cuts, profile, process } = this.plan;
    this.simLines = [];
    for (const cut of good) {
      const op = cuts.indexOf(cut);
      const own = steps.filter(s => s.type === 'cut' && s.op === op);
      if (!own.length || !cut.positions?.length) continue;
      const points = cut.positions.map(p => ({ s: profile.sAt(p.a * RAD), x: p.x }));
      const line = new SurfaceLines({ width: 2.8, lift: 0.36, vertexColors: true });
      const segs = toSegments(profile, points)
        .filter(seg => seg.i > 0 && seg.i <= own.length)
        .map(seg => ({
          ...seg, time: own[seg.i - 1].t0 + (own[seg.i - 1].t1 - own[seg.i - 1].t0) * seg.f,
        }));
      line.setSegments(segs);
      line.userData = { cut, op, start: own[0].t0, end: own[own.length - 1].t1, rate: process.feed / 60 };
      line.visible = false;
      this.rotor.add(line);
      this.simLines.push(line);
    }
  }

  /** Metal left standing at a point in the program. */
  #simulatedMesh(doneOps) {
    const { cuts, profile, ends, job, machine } = this.plan;
    const isDone = source => cuts.some((c, op) => c.source === source && doneOps.has(op));
    const chuckSide = machine.chuck === 'right' ? 'right' : 'left';
    const { length } = job.tube;
    const spare = side => {
      if (side === chuckSide) return STOCK + 60;
      return job[side].type === 'none' ? 0 : STOCK;
    };
    const left = isDone('left') ? ends.left.at : () => -spare('left');
    const right = isDone('right') ? ends.right.at : () => length + spare('right');
    const holes = cuts.filter((c, op) => c.kind === 'opening' && doneOps.has(op)).map(c => c.contour);
    this.#fill(this.part, buildTubeMesh(profile, left, right, holes));

    const parted = isDone(chuckSide);
    this.remnant.group.visible = parted;
    this.part.group.position.x = parted ? (chuckSide === 'left' ? 5 : -5) : 0;
    if (parted) {
      const far = spare(chuckSide);
      this.#fill(this.remnant, chuckSide === 'left'
        ? buildTubeMesh(profile, () => -far, ends.left.at)
        : buildTubeMesh(profile, ends.right.at, () => length + far));
    }
  }

  setTime(time, jump = false) {
    this.time = time;
    if (this.look.mode !== 'sim' || !this.plan) return;
    const { steps, profile, cuts, machine } = this.plan;
    const at = sampleSteps(steps, time);
    if (!at) {
      this.simActiveTorch = false;
      this.simPiercing = false;
      this.torch.setState({ h: machine.head.clearance, torch: false, flicker: 0 });
      this.sparks.clear();
      this.#simulatedMesh(new Set());
      this.#invalidate();
      return;
    }

    if (jump) this.sparks.clear();

    const doneOps = new Set(this.simLines.filter(l => time >= l.userData.end).map(l => l.userData.op));
    const key = [...doneOps].join();
    if (key !== this.done) {
      const before = this.done ? this.done.split(',').map(Number) : [];
      if (!jump && this.done !== null && doneOps.size === before.length + 1) {
        const newest = [...doneOps].find(op => !before.includes(op));
        if (newest !== undefined) this.#drop(cuts[newest]);
      }
      this.done = key;
      this.#simulatedMesh(doneOps);
    }

    // Glowing molten kerf heat trail: stays visible while cooling for ~2.2 s after cut closes
    for (const line of this.simLines) {
      const { op, end, start } = line.userData;
      const cooling = doneOps.has(op) && time - end < COOL_SECONDS;
      line.visible = !doneOps.has(op) || cooling;
      if (!line.visible) continue;
      const running = time > start && time < end + COOL_SECONDS;
      if (running || !line.userData.fresh || line.userData.wasRunning) {
        line.paint((seg, rgb) => {
          if (seg.time > time) rgb.splice(0, 3, 0.78, 0.83, 0.8);
          else sampleHeatColor(time - seg.time, rgb);
        });
        line.userData.fresh = true;
        line.userData.wasRunning = running;
      }
    }

    const phi = at.a * RAD;
    const s = wrapS(profile, profile.sAt(phi));
    const under = profile.polar(s).r;
    const rolled = 1 - this.unroll;
    this.rotor.rotation.x = phi * rolled;
    const spot = placeOnSurface(this.table, s);
    this.torch.position.set(
      at.x - this.middle,
      under * rolled + spot.z * this.unroll,
      -spot.y * this.unroll,
    );
    const flicker = 0.78 + 0.22 * Math.sin(time * 210) * Math.sin(time * 79);
    const finished = time >= this.plan.duration;
    const firing = at.torch && !finished;
    this.simActiveTorch = firing;
    this.simPiercing = firing && (at.step.type === 'pierce' || at.step.type === 'lower');
    this.torch.setState({ h: at.level + at.h - under, torch: firing, flicker });

    if (firing && !jump && !calm()) {
      this.sparks.emit(this.torch.position, {
        piercing: this.simPiercing,
        count: 14,
      });
    }

    // Keep the cutting head tightly in frame in Follow or Macro mode (even at 5x-10x speed) while keeping user orbit & zoom free.
    if ((this.camMode === 'follow' || this.camMode === 'macro') && !this.look.flat) {
      const desired = this.torch.position;
      if (this.tween) {
        this.tween.to.target.copy(desired);
      } else {
        const alpha = jump ? 1 : (this.camMode === 'macro' ? 0.85 : 0.45);
        const dx = (desired.x - this.controls.target.x) * alpha;
        const dy = (desired.y - this.controls.target.y) * alpha;
        const dz = (desired.z - this.controls.target.z) * alpha;
        this.controls.target.x += dx;
        this.controls.target.y += dy;
        this.controls.target.z += dz;
        this.camera.position.x += dx;
        this.camera.position.y += dy;
        this.camera.position.z += dz;
      }
    }

    this.#invalidate();
  }

  /** The offcut falls away once its outline is closed. */
  #drop(cut) {
    if (this.unroll > 0.01 || calm()) return;
    const { profile, ends, job, machine } = this.plan;
    const chuckSide = machine.chuck === 'right' ? 'right' : 'left';
    if (cut.source === chuckSide) return;
    let mesh;
    if (cut.kind === 'opening') mesh = buildSlugMesh(profile, cut.contour);
    else if (cut.source === 'right') mesh = buildTubeMesh(profile, ends.right.at, () => job.tube.length + STOCK);
    else mesh = buildTubeMesh(profile, () => -STOCK, ends.left.at);
    const piece = this.#tubeGroup();
    this.#fill(piece, mesh);
    const holder = new Group();
    piece.group.rotation.x = this.rotor.rotation.x;
    holder.add(piece.group);
    this.scene.add(holder);
    this.falling.push({ holder, piece, born: performance.now(), out: cut.kind === 'end' ? (cut.source === 'right' ? 1 : -1) : 0 });
  }

  #clearFalling() {
    for (const { holder, piece } of this.falling) {
      this.scene.remove(holder);
      for (const key of ['outer', 'inner', 'walls']) piece[key].geometry.dispose();
    }
    this.falling = [];
  }

  #advanceFalling(now) {
    if (!this.falling.length) return;
    const limit = this.plan.profile.maxRadius * 5 + 60;
    for (const f of this.falling) {
      const t = (now - f.born) / 1000;
      f.holder.position.y = -900 * t * t;
      f.holder.position.x = f.out * 60 * t;
    }
    const over = this.falling.filter(f => f.holder.position.y < -limit);
    if (over.length) {
      const rest = this.falling.filter(f => !over.includes(f));
      this.falling = over;
      this.#clearFalling();
      this.falling = rest;
    }
    this.#invalidate();
  }

  #replaceSurfaces() {
    const { table, middle } = this;
    this.pick.place(table, middle);
    this.#placeGroup(this.part);
    if (this.remnant.group.visible) this.#placeGroup(this.remnant);
    for (const line of [this.edges, this.chosen, this.paths, ...this.simLines]) line.place(table, middle);
    const spots = this.pierces.userData.points ?? [];
    const position = this.pierces.geometry.attributes.position;
    if (position && spots.length) {
      const p = {};
      spots.forEach(({ s, x }, i) => {
        if (i >= position.count) return;
        placeOnSurface(table, s, 0.5, false, p);
        position.setXYZ(i, x - middle, p.z, -p.y);
      });
      position.needsUpdate = true;
    }
    this.shadow.material.opacity = 1 - this.unroll;
    this.shadow.visible = this.unroll < 0.98;
    const showRig = this.look.mode === 'sim' && this.unroll < 0.01;
    this.chuck.visible = showRig;
    this.bed.visible = showRig;
  }

  /** World position of a point given in tube axes. */
  world(x, y, z, out = new Vector3()) {
    return out.set(x - this.middle, z, -y);
  }

  onSurface(s, x, lift = 0, out = new Vector3()) {
    const p = placeOnSurface(this.table, wrapS(this.plan.profile, s), lift);
    return out.set(x - this.middle, p.z, -p.y);
  }

  /** Outline of the mating tube as lines of points, or null when it is not shown. */
  mateOutline() {
    if (!this.mate.visible) return null;
    const at = (angle, y) => this.mate.localToWorld(new Vector3(Math.cos(angle), y, Math.sin(angle)));
    const eye = this.mate.worldToLocal(this.camera.position.clone());
    const reach = Math.hypot(eye.x, eye.z);
    const rings = [0.5, -0.5].map(y => Array.from({ length: 49 }, (_, i) => at((i / 24) * Math.PI, y)));
    if (reach <= 1) return rings;
    const towards = Math.atan2(eye.z, eye.x);
    const open = Math.acos(1 / reach);
    return [...rings, ...[towards + open, towards - open].map(angle => [at(angle, 0.5), at(angle, -0.5)])];
  }

  /** Screen position in CSS pixels. */
  project(point) {
    const v = point.clone().project(this.camera);
    return { x: ((v.x + 1) / 2) * this.width, y: ((1 - v.y) / 2) * this.height };
  }

  /** True when the outside of the tube at (s, x) faces the camera. */
  faces(s, x) {
    const p = placeOnSurface(this.table, wrapS(this.plan.profile, s));
    const eye = this.camera.position;
    return (eye.x - (x - this.middle)) * 0 + (eye.y - p.z) * p.nz + (eye.z + p.y) * -p.ny > 0;
  }

  #bounds() {
    const { profile, job, machine } = this.plan;
    const l = job.tube.length;
    const r = profile.maxRadius;
    const sim = this.look.mode === 'sim';
    const chuckLeft = machine.chuck !== 'right';
    const x = sim ? [-l / 2 - (chuckLeft ? 92 : 22), l / 2 + (chuckLeft ? 22 : 92)] : [-l / 2, l / 2];
    if (this.look.flat) {
      const half = profile.perimeter / 2;
      return { x, y: [0, 0], z: [-half, half] };
    }
    return { x, y: [-r - (sim ? 24 : 0), sim ? r + 62 : r], z: [-r, r] };
  }

  /** Distance at which a box just fits the clear part of the screen. */
  #distanceFor(box, target, dir) {
    const right = new Vector3(0, 1, 0).cross(dir).normalize();
    const up = dir.clone().cross(right);
    const half = Math.tan((this.camera.fov * RAD) / 2);
    const clear = Math.max(0.35, 1 - ((this.inset?.top ?? 0) + (this.inset?.bottom ?? 0)) / this.height);
    const tanV = half * clear * 0.94;
    const tanH = ((half * this.width) / this.height) * (this.look.flat && this.look.mode !== 'sim' ? 0.8 : 0.88);
    const c = new Vector3();
    let distance = 1;
    for (const x of box.x) for (const y of box.y) for (const z of box.z) {
      c.set(x, y, z).sub(target);
      const depth = c.dot(dir);
      distance = Math.max(distance, Math.abs(c.dot(right)) / tanH + depth, Math.abs(c.dot(up)) / tanV + depth);
    }
    return distance;
  }

  #homeView() {
    const box = this.#bounds();
    const mid = ([a, b]) => (a + b) / 2;
    const target = new Vector3(mid(box.x), mid(box.y), mid(box.z));
    if (this.look.flat) {
      return { dir: FROM_ABOVE.clone(), target, distance: this.#distanceFor(box, target, FROM_ABOVE), unroll: 1 };
    }
    let best = null;
    for (let turn = 26; turn <= 58; turn += 4) {
      const dir = heading(turn, 36);
      const distance = this.#distanceFor(box, target, dir);
      if (!best || distance < best.distance) best = { dir, target, distance, unroll: 0 };
    }
    return best;
  }

  /** Bring one cut round to face the user. */
  focus(source) {
    if (!this.plan || !this.width || this.look.flat || this.look.mode === 'sim') return;
    const home = this.#homeView();
    const { profile, job, ends, cuts } = this.plan;
    const own = cuts.filter(c => c.source === source && !c.error);
    const to = { ...home };
    if (source === 'left' || source === 'right') {
      const side = source === 'left' ? -1 : 1;
      const depth = ends[source].depth.max;
      const mate = job[source].type === 'saddle' ? job[source].mate : 0;
      const x = side * (job.tube.length / 2 - depth / 2 - (mate ? 0 : profile.maxRadius * 0.7));
      const long = (job[source].turn ?? 0) % 360;
      to.dir = heading(side * 42, Math.cos(long * RAD) < -0.5 ? -8 : 30);
      to.target = new Vector3(x, 0, 0);
      const near = (profile.maxRadius * 3.4 + depth + mate * 1.5) / (job.tube.length || 1);
      to.distance = home.distance * Math.min(1, Math.max(0.3, near * 1.15));
    } else if (own.length) {
      const xs = own.map(c => c.centre.x);
      const phi = profile.polar(own[0].centre.s).phi;
      const span = Math.max(...xs) - Math.min(...xs) + profile.maxRadius * 4;
      const lean = phi - 0.75;
      to.dir = new Vector3(0.38, Math.cos(lean), -Math.sin(lean)).normalize();
      to.target = new Vector3((Math.max(...xs) + Math.min(...xs)) / 2 - this.middle, 0, 0);
      to.distance = home.distance * Math.min(1, Math.max(0.38, (span / job.tube.length) * 1.15));
    }
    this.#go(to);
  }

  fit(animated = true) {
    if (!this.plan || !this.width) return;
    const to = this.#homeView();
    this.controls.enableRotate = !this.look.flat;
    this.controls.touches.ONE = this.look.flat ? TOUCH.PAN : TOUCH.ROTATE;
    this.controls.mouseButtons.LEFT = this.look.flat ? MOUSE.PAN : MOUSE.ROTATE;
    // Wide unrestricted zoom: macro nozzle close-up (~16 mm) to full machine overview (4x+ tube length).
    this.controls.minDistance = Math.min(16, to.distance * 0.04);
    this.controls.maxDistance = Math.max(to.distance * 4, (this.plan.job.tube.length || 300) * 4.5);
    this.#go(to, animated);
  }

  #go(to, animated = true) {
    if (!animated || calm()) {
      this.tween = null;
      this.#pose(to, to, 1);
    } else {
      const offset = this.camera.position.clone().sub(this.controls.target);
      const from = { dir: offset.clone().normalize(), target: this.controls.target.clone(), distance: offset.length(), unroll: this.unroll };
      this.tween = { from, to, start: performance.now(), length: from.unroll === to.unroll ? 420 : 850 };
    }
    this.#invalidate();
  }

  #pose(from, to, t) {
    const dir = from.dir.clone().lerp(to.dir, t).normalize();
    const target = from.target.clone().lerp(to.target, t);
    const distance = from.distance + (to.distance - from.distance) * t;
    this.controls.target.copy(target);
    this.camera.position.copy(target).addScaledVector(dir, distance);
    this.camera.lookAt(target);
    const unroll = from.unroll + (to.unroll - from.unroll) * t;
    if (unroll !== this.unroll) {
      this.unroll = unroll;
      this.table = surfaceTable(this.plan.profile, unroll);
      this.#showMate();
      this.#replaceSurfaces();
      if (this.look.mode === 'sim') this.setTime(this.time, true);
    }
  }

  resize(inset = this.inset) {
    const { clientWidth, clientHeight } = this.canvas.parentElement;
    if (!clientWidth || !clientHeight) return;
    const first = !this.width;
    const before = first || !this.plan ? 0 : this.#homeView().distance;
    this.inset = inset;
    this.width = clientWidth;
    this.height = clientHeight;
    // Full native DPR up to 3x for razor-sharp high-DPI phone rendering.
    this.renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2));
    this.renderer.setSize(clientWidth, clientHeight, false);
    this.camera.aspect = clientWidth / clientHeight;
    const drop = ((inset?.bottom ?? 0) - (inset?.top ?? 0)) / 2;
    this.camera.setViewOffset(clientWidth, clientHeight, 0, drop, clientWidth, clientHeight);
    this.camera.updateProjectionMatrix();
    if (first) this.fit(false);
    else if (before) this.#rescale(this.#homeView().distance / before);
    this.#render();
  }

  /** Same view, nearer or further, so the part keeps its place as the stage changes size. */
  #rescale(ratio) {
    if (this.tween) this.tween.to = { ...this.tween.to, distance: this.tween.to.distance * ratio };
    const { target } = this.controls;
    this.controls.minDistance = Math.min(16, this.controls.minDistance * ratio);
    this.controls.maxDistance = Math.max(this.controls.maxDistance * ratio, (this.plan?.job.tube.length || 300) * 4.5);
    this.camera.position.sub(target).multiplyScalar(ratio).add(target);
  }

  #hit(event) {
    const box = this.canvas.getBoundingClientRect();
    const at = new Vector2(
      ((event.clientX - box.left) / box.width) * 2 - 1,
      1 - ((event.clientY - box.top) / box.height) * 2,
    );
    this.raycaster.setFromCamera(at, this.camera);
    const hit = this.raycaster.intersectObject(this.pick, false)[0];
    return hit ? { s: hit.uv.x, x: hit.uv.y } : null;
  }

  /** The cut nearest to a point on the tube, if one is close enough to mean it. */
  #cutAt({ s, x }) {
    const { cuts, profile, ends } = this.plan;
    const reach = this.camera.position.distanceTo(this.controls.target) * 0.022;
    let best = null;
    cuts.forEach(cut => {
      if (cut.error) return;
      let gap;
      if (cut.kind === 'end') gap = Math.abs(x - ends[cut.source].at(s));
      else {
        const inside = cut.contour.map(p => ({ s: wrapS(profile, p.s - cut.centre.s), x: p.x }));
        const ds = Math.abs(wrapS(profile, s - cut.centre.s));
        const hs = Math.max(...inside.map(p => Math.abs(p.s)));
        const x0 = Math.min(...inside.map(p => p.x));
        const x1 = Math.max(...inside.map(p => p.x));
        gap = Math.max(ds - hs, x0 - x, x - x1, 0);
      }
      if (gap < reach && (!best || gap < best.gap)) best = { cut, gap };
    });
    return best?.cut ?? null;
  }

  #down = event => {
    if (!this.plan || (event.pointerType === 'mouse' && event.button !== 0)) return;
    this.pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false, drag: null };
    if (this.look.mode !== 'part' || !this.look.editing) return;
    const hit = this.#hit(event);
    const cut = hit && this.#cutAt(hit);
    if (!cut || cut.kind !== 'opening' || cut.source !== this.look.editing) return;
    this.pointer.drag = { hit, source: cut.source };
    this.canvas.setPointerCapture(event.pointerId);
    this.controls.enabled = false;
    this.handlers.onDrag?.({ phase: 'start', source: cut.source });
    event.stopImmediatePropagation();
  };

  #move = event => {
    const { pointer } = this;
    if (!pointer || event.pointerId !== pointer.id) return;
    if (Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 7) pointer.moved = true;
    if (!pointer.drag || !pointer.moved) return;
    const hit = this.#hit(event);
    if (hit) {
      this.handlers.onDrag?.({
        phase: 'move', source: pointer.drag.source,
        dx: hit.x - pointer.drag.hit.x, ds: wrapS(this.plan.profile, hit.s - pointer.drag.hit.s),
      });
    }
  };

  #up = event => {
    const { pointer } = this;
    if (!pointer || event.pointerId !== pointer.id) return;
    this.pointer = null;
    if (pointer.drag) {
      this.controls.enabled = true;
      this.handlers.onDrag?.({ phase: 'end', source: pointer.drag.source });
      return;
    }
    if (pointer.moved || event.type === 'pointercancel') return;
    const hit = this.#hit(event);
    this.handlers.onPick?.(hit ? this.#cutAt(hit)?.source ?? null : null);
  };

  #invalidate = () => {
    if (!this.queued) this.queued = requestAnimationFrame(this.#tick);
  };

  #tick = now => {
    this.queued = 0;
    const dt = this.lastTick ? (now - this.lastTick) / 1000 : 1 / 60;
    this.lastTick = now;

    if (this.tween) {
      const t = Math.min(1, (now - this.tween.start) / this.tween.length);
      this.#pose(this.tween.from, this.tween.to, ease(Math.max(0, t)));
      if (t >= 1) this.tween = null;
      this.#invalidate();
    } else {
      this.controls.update();
    }

    if (this.look.mode === 'sim' && (this.simActiveTorch || this.sparks.hasActive())) {
      const stillAlive = this.sparks.update(dt);
      if (stillAlive) this.#invalidate();
    }

    this.#advanceFalling(now);
    this.#render();
  };

  #render() {
    if (!this.width || !this.plan) return;
    this.renderer.render(this.scene, this.camera);
    this.handlers.onFrame?.(this);
  }

  dispose() {
    cancelAnimationFrame(this.queued);
    this.queued = 0;
    this.canvas.removeEventListener('pointerdown', this.#down);
    this.canvas.removeEventListener('pointermove', this.#move);
    this.canvas.removeEventListener('pointerup', this.#up);
    this.canvas.removeEventListener('pointercancel', this.#up);
    this.#clearFalling();
    this.sparks?.dispose();
    this.torch?.disposeTextures?.();
    this.envTexture?.dispose();
    const disposed = new Set();
    const disposeMaterial = mat => {
      if (!mat || disposed.has(mat)) return;
      disposed.add(mat);
      for (const value of Object.values(mat)) {
        if (value && typeof value === 'object' && typeof value.dispose === 'function' && !disposed.has(value)) {
          disposed.add(value);
          value.dispose();
        }
      }
      mat.dispose?.();
    };
    this.scene?.traverse(obj => {
      if (obj.geometry && !disposed.has(obj.geometry)) {
        disposed.add(obj.geometry);
        obj.geometry.dispose?.();
      }
      if (Array.isArray(obj.material)) obj.material.forEach(disposeMaterial);
      else if (obj.material) disposeMaterial(obj.material);
    });
    this.controls.dispose();
    this.renderer.dispose();
  }
}
