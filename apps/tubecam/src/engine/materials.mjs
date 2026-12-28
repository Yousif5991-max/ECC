/**
 * Starting values for 45 A air plasma with shielded consumables and
 * 1.5–3 kW fiber laser tube cutters.
 *
 * Plasma figures (Hypertherm Powermax45 XP): mild steel 5560 mm/min at 2 mm
 * and 3960 at 3 mm (best quality), then 2110 at 6 mm, 920 at 10, 690 at 12 and
 * 400 at 16 (production); stainless 4725 at 3 mm; aluminium 7120 at 3 mm and
 * 3095 at 6 mm (production); 1.4 mm kerf and 0.2 s pierce delay at 2 mm.
 *
 * Fiber laser figures (typical 2 kW fiber laser tube cutter): 0.16–0.22 mm
 * kerf, 0.05–0.3 s pierce delay, N2/O2/Air assist gas, and capacitive height
 * following. Always verify against your machine's cut chart.
 */

export const PROCESS_KINDS = [
  { value: 'laser', label: 'Fiber Laser' },
  { value: 'plasma', label: 'Plasma' },
];

export const ASSIST_GASES = ['N2', 'O2', 'Air'];

export const MATERIALS = {
  mild: {
    name: 'Mild steel', density: 7.85,
    feed: [[2, 5560], [3, 3960], [6, 2110], [10, 920], [12, 690], [16, 400]],
    laser: {
      kerf: 0.18, assistGas: 'O2', laserPower: 85,
      feed: [[1, 14000], [2, 9500], [3, 6800], [6, 3600], [10, 1800], [12, 1300], [16, 800]],
      pierceDelay: [[1, 0.05], [2, 0.08], [3, 0.12], [6, 0.22], [10, 0.3], [16, 0.3]],
    },
  },
  stainless: {
    name: 'Stainless', density: 7.95,
    feed: [[2, 5200], [3, 3700], [6, 1700], [10, 750]],
    laser: {
      kerf: 0.16, assistGas: 'N2', laserPower: 90,
      feed: [[1, 15000], [2, 10500], [3, 7200], [6, 3400], [10, 1500]],
      pierceDelay: [[1, 0.05], [2, 0.08], [3, 0.12], [6, 0.22], [10, 0.3]],
    },
  },
  aluminium: {
    name: 'Aluminium', density: 2.7,
    feed: [[2, 8200], [3, 6000], [6, 3095], [10, 1400]],
    laser: {
      kerf: 0.22, assistGas: 'N2', laserPower: 95,
      feed: [[1, 13500], [2, 9200], [3, 6400], [6, 3000], [10, 1300]],
      pierceDelay: [[1, 0.06], [2, 0.1], [3, 0.15], [6, 0.25], [10, 0.3]],
    },
  },
};

const PIERCE_DELAY = [[2, 0.2], [3, 0.3], [6, 0.5], [10, 0.8], [12, 1.2], [16, 2]];

/** Straight-line interpolation on log scales, held at both ends of the table. */
function lookUp(table, wall) {
  if (wall <= table[0][0]) return table[0][1];
  for (let i = 1; i < table.length; i++) {
    const [w1, v1] = table[i];
    const [w0, v0] = table[i - 1];
    if (wall <= w1) {
      const t = Math.log(wall / w0) / Math.log(w1 / w0);
      return v0 * (v1 / v0) ** t;
    }
  }
  return table[table.length - 1][1];
}

export function startingProcess(tube, processKind = 'plasma') {
  const mat = MATERIALS[tube.material];
  if (processKind === 'laser' && mat?.laser) {
    const lp = mat.laser;
    return {
      feed: Math.round(lookUp(lp.feed, tube.wall) / 10) * 10,
      kerf: lp.kerf,
      pierceDelay: Math.round(lookUp(lp.pierceDelay, tube.wall) * 100) / 100,
      laserPower: lp.laserPower,
      assistGas: lp.assistGas,
    };
  }
  return {
    feed: Math.round(lookUp(mat.feed, tube.wall) / 10) * 10,
    kerf: 1.4,
    pierceDelay: Math.round(lookUp(PIERCE_DELAY, tube.wall) * 10) / 10,
  };
}

/** The job's own values where set, otherwise starting values for the tube and process kind. */
export function resolveProcess(job, machine = null) {
  const kind = machine?.processKind === 'laser' ? 'laser' : 'plasma';
  return { ...startingProcess(job.tube, kind), ...job.process };
}

/** Checks whether tube wall thickness falls inside the material cut table range. */
export function wallInMaterialRange(tube, processKind = 'plasma') {
  const mat = MATERIALS[tube.material];
  if (!mat) return { inRange: false, min: 0, max: 0, materialName: String(tube.material) };
  const table = processKind === 'laser' && mat.laser ? mat.laser.feed : mat.feed;
  const min = table[0][0];
  const max = table[table.length - 1][0];
  return { inRange: tube.wall >= min && tube.wall <= max, min, max, materialName: mat.name };
}
