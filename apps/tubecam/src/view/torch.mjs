/**
 * Process-aware cutting head (Fiber Laser or Plasma) on a floating Z carriage,
 * plus a zero-allocation GPU spark particle emitter.
 * The head group's origin is the nozzle tip on the tube surface.
 */

/* global document */

import {
  AdditiveBlending, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, CylinderGeometry,
  Group, LatheGeometry, Mesh, MeshBasicMaterial, MeshStandardMaterial, PointLight, Points,
  PointsMaterial, Sprite, SpriteMaterial, Vector2,
} from 'three';

function radialTexture(stops) {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return new CanvasTexture(canvas);
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [at, col] of stops) g.addColorStop(at, col);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return new CanvasTexture(canvas);
}

const lathe = (points, material) => new Mesh(new LatheGeometry(points.map(([r, y]) => new Vector2(r, y)), 40), material);

export function createTorch() {
  const group = new Group();
  const nozzleMat = new MeshStandardMaterial({ color: 0xc98f4e, metalness: 0.96, roughness: 0.24 });
  const ceramicMat = new MeshStandardMaterial({ color: 0xf1f5f9, metalness: 0.05, roughness: 0.35 });
  const shell = new MeshStandardMaterial({ color: 0x1e2428, metalness: 0.32, roughness: 0.45 });
  const plate = new MeshStandardMaterial({ color: 0x9aa3a2, metalness: 0.88, roughness: 0.32 });
  const markMat = new MeshStandardMaterial({ color: 0xd9480f, metalness: 0.25, roughness: 0.42 });

  const torch = new Group();
  const nozzle = lathe([[0.85, 0], [2.4, 0.3], [4.4, 3.6], [6.4, 8.6], [6.4, 11], [5.4, 11.2]], nozzleMat);
  nozzle.castShadow = true;
  torch.add(nozzle);

  // Ceramic capacitive height-sensor ring (shown in Fiber Laser mode)
  const ceramic = new Mesh(new CylinderGeometry(6.6, 6.45, 3.2, 40), ceramicMat);
  ceramic.position.y = 12.6;
  ceramic.visible = false;
  torch.add(ceramic);

  const body = lathe([[5.4, 11], [8.6, 12.8], [9.2, 15.5], [9.2, 58], [8, 60], [0, 60]], shell);
  body.castShadow = true;
  torch.add(body);

  const band = new Mesh(new CylinderGeometry(9.4, 9.4, 3.0, 40), markMat);
  band.position.y = 20;
  torch.add(band);

  const clamp = new Mesh(new BoxGeometry(25, 14, 15), plate);
  clamp.position.set(0, 40, -9);
  clamp.castShadow = true;
  torch.add(clamp);

  const carriage = new Group();
  const slide = new Mesh(new BoxGeometry(18, 48, 3.5), shell);
  slide.position.set(0, 46, -18.5);
  carriage.add(slide);
  const top = new Mesh(new BoxGeometry(22, 4, 12), shell);
  top.position.set(0, 70, -14);
  carriage.add(top);
  const micro = new Mesh(new BoxGeometry(6, 5, 5), markMat);
  micro.position.set(7, 65.4, -12);
  carriage.add(micro);

  // Core beam / arc + outer volumetric sheath + assist gas cone shimmer
  const arcMat = new MeshBasicMaterial({ color: 0xeaf3ff });
  const arc = new Mesh(new CylinderGeometry(0.75, 0.45, 1, 16), arcMat);
  const sheathMat = new MeshBasicMaterial({
    color: 0x7cb8ff, transparent: true, opacity: 0.38, blending: AdditiveBlending, depthWrite: false,
  });
  const sheath = new Mesh(new CylinderGeometry(1.6, 1.1, 1, 16), sheathMat);
  const gasMat = new MeshBasicMaterial({
    color: 0x38bdf8, transparent: true, opacity: 0.14, blending: AdditiveBlending, depthWrite: false,
  });
  const gasCone = new Mesh(new CylinderGeometry(0.9, 3.4, 1, 20, 1, true), gasMat);

  const plasmaTex = radialTexture([
    [0, 'rgba(255,255,255,1)'],
    [0.16, 'rgba(214,232,255,0.88)'],
    [0.42, 'rgba(120,160,255,0.24)'],
    [1, 'rgba(80,110,255,0)'],
  ]);
  const laserTex = radialTexture([
    [0, 'rgba(255,255,255,1)'],
    [0.12, 'rgba(255,248,210,0.96)'],
    [0.32, 'rgba(120,230,255,0.34)'],
    [1, 'rgba(40,180,255,0)'],
  ]);
  const glowMat = new SpriteMaterial({
    map: plasmaTex, blending: AdditiveBlending, depthWrite: false, transparent: true,
  });
  const glow = new Sprite(glowMat);
  glow.scale.setScalar(34);

  const light = new PointLight(0xbcd4ff, 0, 180, 1.55);
  light.position.y = 3;
  group.add(torch, carriage, arc, sheath, gasCone, glow, light);

  let mode = 'plasma';
  group.setProcessKind = kind => {
    mode = kind === 'laser' ? 'laser' : 'plasma';
    const isLaser = mode === 'laser';
    nozzleMat.color.setHex(isLaser ? 0xd87a4a : 0xc98f4e);
    nozzleMat.roughness = isLaser ? 0.2 : 0.28;
    markMat.color.setHex(isLaser ? 0x0ea5e9 : 0xd9480f);
    ceramic.visible = isLaser;
    arcMat.color.setHex(isLaser ? 0xf0fdff : 0xeaf3ff);
    sheathMat.color.setHex(isLaser ? 0x38bdf8 : 0x7cb8ff);
    glowMat.map = isLaser ? laserTex : plasmaTex;
    glowMat.needsUpdate = true;
    light.color.setHex(isLaser ? 0xfff0cc : 0xbcd4ff);
  };

  /** h: carriage height above the surface. The head itself cannot go below 0. */
  group.setState = ({ h, torch: on, flicker = 1 }) => {
    const isLaser = mode === 'laser';
    const tip = Math.max(0, h);
    torch.position.y = tip;
    carriage.position.y = h;
    arc.visible = on;
    sheath.visible = on;
    gasCone.visible = on && isLaser;
    glow.visible = on;
    light.intensity = on ? (isLaser ? 12500 : 9500) * flicker : 0;

    const beamLen = Math.max(0.5, tip + 3.2);
    arc.scale.set(isLaser ? 0.28 : 1.0, beamLen, isLaser ? 0.28 : 1.0);
    arc.position.y = tip - beamLen / 2;

    sheath.scale.set(isLaser ? 0.45 : 1.0, beamLen, isLaser ? 0.45 : 1.0);
    sheath.position.y = tip - beamLen / 2;
    sheathMat.opacity = (isLaser ? 0.5 : 0.32) * flicker;

    gasCone.scale.set(1, Math.max(0.6, tip + 1.2), 1);
    gasCone.position.y = tip - Math.max(0.6, tip + 1.2) / 2;
    gasMat.opacity = 0.1 + 0.08 * flicker;

    glowMat.opacity = (isLaser ? 0.85 : 0.75) + 0.2 * flicker;
    glow.scale.setScalar((isLaser ? 22 : 30) + (isLaser ? 5 : 7) * flicker);
  };

  group.disposeTextures = () => {
    plasmaTex.dispose();
    laserTex.dispose();
  };

  group.setProcessKind('plasma');
  group.setState({ h: 15, torch: false });
  return group;
}

/**
 * Zero-allocation GPU spark particle system for realistic Fiber Laser and Plasma cutting.
 * Sprays directional molten sparks with gravity, velocity spread, and heat-color cooling.
 */
export function createSparkSystem(maxSparks = 420) {
  const positions = new Float32Array(maxSparks * 3);
  const colors = new Float32Array(maxSparks * 3);
  const velocities = new Float32Array(maxSparks * 3);
  const life = new Float32Array(maxSparks);
  const maxLife = new Float32Array(maxSparks);
  positions.fill(99999);

  const geometry = new BufferGeometry();
  const posAttr = new BufferAttribute(positions, 3);
  const colAttr = new BufferAttribute(colors, 3);
  geometry.setAttribute('position', posAttr);
  geometry.setAttribute('color', colAttr);

  const tex = radialTexture([
    [0, 'rgba(255,255,255,1)'],
    [0.28, 'rgba(255,235,165,0.95)'],
    [0.65, 'rgba(255,140,35,0.45)'],
    [1, 'rgba(255,60,0,0)'],
  ]);

  const material = new PointsMaterial({
    size: 5.5,
    sizeAttenuation: true,
    vertexColors: true,
    map: tex,
    blending: AdditiveBlending,
    depthWrite: false,
    transparent: true,
    opacity: 0.95,
  });

  const points = new Points(geometry, material);
  points.frustumCulled = false;

  let cursor = 0;
  let activeCount = 0;

  const emit = (origin, { kind = 'plasma', piercing = false, count = 12 } = {}) => {
    const isLaser = kind === 'laser';
    const speedBase = isLaser ? 360 : 210;
    const speedSpan = isLaser ? 340 : 240;
    for (let n = 0; n < count; n++) {
      const i = cursor;
      cursor = (cursor + 1) % maxSparks;
      const i3 = i * 3;
      positions[i3] = origin.x + (Math.random() - 0.5) * (isLaser ? 1.4 : 2.8);
      positions[i3 + 1] = origin.y + (Math.random() - 0.5) * 1.2;
      positions[i3 + 2] = origin.z + (Math.random() - 0.5) * (isLaser ? 1.4 : 2.8);

      const az = Math.random() * Math.PI * 2;
      const speed = speedBase + Math.random() * speedSpan;
      // Piercing splashes upward/outward; cutting sprays mostly down-and-out slag + bright top sparks.
      const up = piercing
        ? 0.25 + Math.random() * 0.85
        : (Math.random() < 0.35 ? 0.15 + Math.random() * 0.6 : -(0.25 + Math.random() * 0.75));
      const horiz = Math.sqrt(Math.max(0.05, 1 - up * up)) * (isLaser ? 0.65 : 0.95);
      velocities[i3] = Math.cos(az) * horiz * speed;
      velocities[i3 + 1] = up * speed;
      velocities[i3 + 2] = Math.sin(az) * horiz * speed;

      const ttl = (isLaser ? 0.22 : 0.32) + Math.random() * (isLaser ? 0.32 : 0.45);
      life[i] = ttl;
      maxLife[i] = ttl;
      colors[i3] = 1;
      colors[i3 + 1] = isLaser ? 0.98 : 0.92;
      colors[i3 + 2] = isLaser ? 0.86 : 0.68;
    }
  };

  const update = dt => {
    const step = Math.min(Math.max(dt, 0.001), 0.05);
    const drag = Math.max(0, 1 - step * 1.4);
    activeCount = 0;
    for (let i = 0; i < maxSparks; i++) {
      if (life[i] <= 0) continue;
      life[i] -= step;
      const i3 = i * 3;
      if (life[i] <= 0) {
        positions[i3] = 99999;
        positions[i3 + 1] = 99999;
        positions[i3 + 2] = 99999;
        colors[i3] = 0;
        colors[i3 + 1] = 0;
        colors[i3 + 2] = 0;
        continue;
      }
      activeCount++;
      velocities[i3] *= drag;
      velocities[i3 + 1] = velocities[i3 + 1] * drag - 980 * step;
      velocities[i3 + 2] *= drag;
      positions[i3] += velocities[i3] * step;
      positions[i3 + 1] += velocities[i3 + 1] * step;
      positions[i3 + 2] += velocities[i3 + 2] * step;

      // Cool from white-hot -> gold -> orange -> dark red
      const frac = Math.max(0, life[i] / (maxLife[i] || 0.3));
      colors[i3] = Math.min(1, frac * 1.65);
      colors[i3 + 1] = Math.max(0, Math.min(1, (frac - 0.12) * 1.35));
      colors[i3 + 2] = Math.max(0, (frac - 0.55) * 2.1);
    }
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    return activeCount > 0;
  };

  const clear = () => {
    life.fill(0);
    positions.fill(99999);
    colors.fill(0);
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    activeCount = 0;
  };

  const dispose = () => {
    geometry.dispose();
    material.dispose();
    tex.dispose();
  };

  return { points, emit, update, clear, dispose, hasActive: () => activeCount > 0 };
}
