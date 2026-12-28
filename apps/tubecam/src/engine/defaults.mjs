/** Starting job and machine. Lengths in mm, angles in degrees, rates per minute. */

let serial = 0;
export const newId = () => `c${Date.now().toString(36)}${(serial++).toString(36)}`;

export const COMMON_SIZES = {
  round: [21.3, 26.9, 33.7, 42.4, 48.3, 60.3, 76.1, 88.9, 114.3].map(od => ({ od })),
  square: [25, 30, 40, 50, 60, 80, 100].map(width => ({ width })),
  rect: [[40, 20], [50, 30], [60, 40], [80, 40], [100, 50], [120, 60]].map(([width, height]) => ({ width, height })),
};

export const newEnd = (type = 'straight') => ({ type, angle: type === 'saddle' ? 90 : 45, turn: 0, mate: 60.3, offset: 0, fit: 'outside' });

const OPENING_SHAPES = {
  hole: { size: 16 },
  slot: { length: 40, width: 14, turn: 0 },
  rect: { length: 40, width: 25, corner: 3, turn: 0 },
  polygon: { size: 24, sides: 6, turn: 0 },
  branch: { size: 33.7, angle: 60 },
};

export function newOpening(type, x) {
  return {
    id: newId(), type, x, at: 0, face: 'top', offset: 0,
    count: 1, pitch: 50, around: 1, wrap: false, ...OPENING_SHAPES[type],
  };
}

export function defaultJob() {
  return {
    id: newId(),
    name: 'Handrail brace',
    tube: { shape: 'round', od: 60.3, width: 60, height: 40, corner: 6, wall: 3.2, length: 340, material: 'mild' },
    left: { ...newEnd('miter'), angle: 45 },
    right: { ...newEnd('saddle'), mate: 76.1, fit: 'inside' },
    openings: [
      { ...newOpening('slot', 150), length: 46, width: 14 },
      { ...newOpening('hole', 205), size: 14, count: 3, pitch: 32 },
    ],
    process: {},
  };
}

export function blankJob() {
  const job = defaultJob();
  return { ...job, name: 'New part', left: newEnd(), right: newEnd(), openings: [] };
}

/**
 * Default machine profile for a 5-axis bevel Fiber Laser tube cutter
 * (X/Y/Z linear head + B ±45° bevel tilt [B0 vertical in PR #1] + fixed A rotating chuck).
 */
export function defaultMachine() {
  return {
    controller: 'grblhal',
    laserPowerKw: 2,
    rotaryWord: 'A',
    rotaryUnits: 'deg',
    rotaryReverse: false,
    units: 'mm',
    chuck: 'left',
    chuckKeepOut: 0,
    workpieceOffsetX: 0,
    safeZ: 0,
    rotaryLimit: 0,
    unwindRotary: false,
    dwellUnits: 's',
    torchOn: '',
    torchOff: '',
    thcOn: '',
    thcOff: '',
    travelX: 3000,
    rapidX: 10000,
    rapidA: 7200,
    rapidZ: 5000,
    leadIn: 5,
    overcut: 4,
    leadOut: 0,
    head: {
      touchOff: false,
      capacitiveFollow: true,
      followHeight: false,
      switchTravel: 1.5,
      probeFeed: 600,
      probeDistance: 60,
      pierceHeight: 3.8,
      cutHeight: 1.5,
      plungeFeed: 1500,
      clearance: 15,
    },
  };
}
