/**
 * The floating head: a torch on a sliding plate. During touch-off the torch
 * rests on the tube while the carriage keeps going until the switch trips.
 * The group's origin is the nozzle tip.
 */

/* global document */

import {
  AdditiveBlending, BoxGeometry, CanvasTexture, CylinderGeometry, Group, LatheGeometry, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, PointLight, Sprite, SpriteMaterial, Vector2,
} from 'three';

function glowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return new CanvasTexture(canvas);
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.16, 'rgba(214,232,255,0.85)');
  g.addColorStop(0.42, 'rgba(120,160,255,0.22)');
  g.addColorStop(1, 'rgba(80,110,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return new CanvasTexture(canvas);
}

const lathe = (points, material) => new Mesh(new LatheGeometry(points.map(([r, y]) => new Vector2(r, y)), 40), material);

export function createTorch() {
  const group = new Group();
  const brass = new MeshStandardMaterial({ color: 0xc98f4e, metalness: 0.95, roughness: 0.28 });
  const shell = new MeshStandardMaterial({ color: 0x20262a, metalness: 0.2, roughness: 0.55 });
  const plate = new MeshStandardMaterial({ color: 0x9aa3a2, metalness: 0.85, roughness: 0.4 });
  const mark = new MeshStandardMaterial({ color: 0xd9480f, metalness: 0.1, roughness: 0.6 });

  const torch = new Group();
  torch.add(lathe([[0.9, 0], [3.2, 0], [4.6, 3], [6.4, 8], [6.4, 11], [5.4, 11.2]], brass));
  torch.add(lathe([[5.4, 11], [8.6, 12.5], [9.2, 15], [9.2, 58], [8, 60], [0, 60]], shell));
  const band = new Mesh(new CylinderGeometry(9.35, 9.35, 2.4, 40), mark);
  band.position.y = 19;
  torch.add(band);
  const clamp = new Mesh(new BoxGeometry(25, 14, 15), plate);
  clamp.position.set(0, 40, -9);
  torch.add(clamp);

  const carriage = new Group();
  const slide = new Mesh(new BoxGeometry(18, 46, 3.5), shell);
  slide.position.set(0, 46, -18.5);
  carriage.add(slide);
  const top = new Mesh(new BoxGeometry(22, 4, 12), shell);
  top.position.set(0, 70, -14);
  carriage.add(top);
  const micro = new Mesh(new BoxGeometry(6, 5, 5), mark);
  micro.position.set(7, 65.4, -12);
  carriage.add(micro);

  const arc = new Mesh(new CylinderGeometry(0.75, 0.45, 1, 12), new MeshBasicMaterial({ color: 0xeaf3ff }));
  const glow = new Sprite(new SpriteMaterial({ map: glowTexture(), blending: AdditiveBlending, depthWrite: false, transparent: true }));
  glow.scale.setScalar(34);
  const light = new PointLight(0xbcd4ff, 0, 160, 1.6);
  light.position.y = 3;
  group.add(torch, carriage, arc, glow, light);

  /** h: carriage height above the surface. The torch itself cannot go below 0. */
  group.setState = ({ h, torch: on, flicker = 1 }) => {
    const tip = Math.max(0, h);
    torch.position.y = tip;
    carriage.position.y = h;
    arc.visible = on;
    glow.visible = on;
    light.intensity = on ? 9000 * flicker : 0;
    arc.scale.y = Math.max(0.5, tip + 3);
    arc.position.y = tip - (tip + 3) / 2;
    glow.material.opacity = 0.75 + 0.25 * flicker;
    glow.scale.setScalar(30 + 6 * flicker);
  };
  group.setState({ h: 15, torch: false });
  return group;
}
