/**
 * Starting values for 45 A air plasma with shielded consumables.
 *
 * Published figures (Hypertherm Powermax45 XP): mild steel 5560 mm/min at 2 mm
 * and 3960 at 3 mm (best quality), then 2110 at 6 mm, 920 at 10, 690 at 12 and
 * 400 at 16 (production); stainless 4725 at 3 mm; aluminium 7120 at 3 mm and
 * 3095 at 6 mm (production); 1.4 mm kerf and 0.2 s pierce delay at 2 mm; 1.5 mm
 * cut height and 3.8 mm pierce height. Everything between and beyond those
 * points is estimated, so the app always asks the user to check a cut chart.
 */

export const MATERIALS = {
  mild: { name: 'Mild steel', density: 7.85, feed: [[2, 5560], [3, 3960], [6, 2110], [10, 920], [12, 690], [16, 400]] },
  stainless: { name: 'Stainless', density: 7.95, feed: [[2, 5200], [3, 3700], [6, 1700], [10, 750]] },
  aluminium: { name: 'Aluminium', density: 2.7, feed: [[2, 8200], [3, 6000], [6, 3095], [10, 1400]] },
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

export function startingProcess(tube) {
  return {
    feed: Math.round(lookUp(MATERIALS[tube.material].feed, tube.wall) / 10) * 10,
    kerf: 1.4,
    pierceDelay: Math.round(lookUp(PIERCE_DELAY, tube.wall) * 10) / 10,
  };
}

/** The job's own values where set, otherwise starting values for the tube. */
export function resolveProcess(job) {
  return { ...startingProcess(job.tube), ...job.process };
}

/** Checks whether tube wall thickness falls inside the material cut table range. */
export function wallInMaterialRange(tube) {
  const mat = MATERIALS[tube.material];
  if (!mat) return { inRange: false, min: 0, max: 0, materialName: String(tube.material) };
  const min = mat.feed[0][0];
  const max = mat.feed[mat.feed.length - 1][0];
  return { inRange: tube.wall >= min && tube.wall <= max, min, max, materialName: mat.name };
}
