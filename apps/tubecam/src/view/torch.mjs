/**
 * 5-axis fiber-laser cutting head with capacitive ceramic ring, copper nozzle,
 * and B-axis bevel pivot (origin sits at the focal nozzle tip projection).
 */

/* global document */

import {
  AdditiveBlending, BoxGeometry, CanvasTexture, CylinderGeometry, Group, LatheGeometry, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, PointLight, Sprite, SpriteMaterial, Vector2,
} from 'three';

const RAD = Math.PI / 180;

function glowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return new CanvasTexture(canvas);
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.18, 'rgba(255,235,175,0.9)');
  g.addColorStop(0.45, 'rgba(255,130,45,0.28)');
  g.addColorStop(1, 'rgba(255,90,20,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return new CanvasTexture(canvas);
}

const lathe = (points, material) => new Mesh(new LatheGeometry(points.map(([r, y]) => new Vector2(r, y)), 40), material);

export function createTorch() {
  const group = new Group();
  const copper = new MeshStandardMaterial({ color: 0xcf8242, metalness: 0.95, roughness: 0.25 });
  const ceramic = new MeshStandardMaterial({ color: 0xe6e4dc, metalness: 0.05, roughness: 0.4 });
  const shell = new MeshStandardMaterial({ color: 0x1e2428, metalness: 0.35, roughness: 0.48 });
  const collar = new MeshStandardMaterial({ color: 0x2f7d4f, metalness: 0.2, roughness: 0.42 });

  const head = new Group();
  // Slim conical fiber-laser nozzle
  head.add(lathe([[0.6, 0], [1.8, 0], [4.2, 5], [5.8, 11], [5.8, 13]], copper));
  // Ceramic capacitive ring
  head.add(lathe([[5.8, 13], [6.6, 13.5], [6.6, 18.5], [5.8, 19]], ceramic));
  // Collimator & focus barrel
  head.add(lathe([[5.8, 19], [9.5, 22], [9.8, 66], [8.5, 68], [0, 68]], shell));
  const band = new Mesh(new CylinderGeometry(10.0, 10.0, 2.8, 40), collar);
  band.position.y = 26;
  head.add(band);
  const block = new Mesh(new BoxGeometry(18, 28, 14), shell);
  block.position.set(0, 50, -10);
  head.add(block);

  const beam = new Mesh(new CylinderGeometry(0.45, 0.3, 1, 12), new MeshBasicMaterial({ color: 0xfff5d6 }));
  const glow = new Sprite(new SpriteMaterial({ map: glowTexture(), blending: AdditiveBlending, depthWrite: false, transparent: true }));
  glow.scale.setScalar(26);
  const light = new PointLight(0xffb566, 0, 140, 1.6);
  light.position.y = 2.5;
  group.add(head, beam, glow, light);

  /** h: nozzle tip standoff above surface; b: B-axis bevel tilt in degrees. */
  group.setState = ({ h, laser, torch, b = 0, flicker = 1 }) => {
    const on = Boolean(laser ?? torch);
    const tip = Math.max(0, h);
    head.position.y = tip;
    head.rotation.z = -b * RAD;
    beam.visible = on;
    glow.visible = on;
    light.intensity = on ? 8500 * flicker : 0;
    const beamLen = Math.max(0.5, tip + 2.5);
    beam.scale.y = beamLen;
    beam.position.set(
      Math.sin(b * RAD) * (beamLen * 0.5),
      tip - Math.cos(b * RAD) * (beamLen * 0.5),
      0,
    );
    beam.rotation.z = -b * RAD;
    glow.material.opacity = 0.78 + 0.22 * flicker;
    glow.scale.setScalar(24 + 5 * flicker);
  };
  group.setState({ h: 20, laser: false, b: 0 });
  return group;
}
