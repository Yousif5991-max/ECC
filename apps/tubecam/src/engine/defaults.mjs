/** Starting job and machine. Lengths in mm, angles in degrees, rates per minute. */

export const STARFIRE_MODELS = ['SF-2100C', 'SF-2100S', 'SF-2200S', 'SF-2300S'];
export const STARFIRE_FEED_MODES = ['G94', 'G93'];
export const STARFIRE_DWELL_MODES = ['G04P', 'G04X', 'internal'];
export const STARFIRE_END_CODES = ['M30', 'M02'];

export const CONTROLLERS = {
  grbl: { name: 'GRBL 1.1', extension: 'nc', rotary: 'Y', allowedRotaries: ['Y'], probe: 'G38.2', on: 'M3 S1000', off: 'M5', dwell: true, setup: [] },
  grblhal: { name: 'grblHAL / FluidNC', extension: 'nc', rotary: 'A', allowedRotaries: ['A', 'B', 'C', 'Y'], probe: 'G38.2', on: 'M3 S1000', off: 'M5', dwell: true, setup: [] },
  linuxcnc: {
    name: 'LinuxCNC (QtPlasmaC)', extension: 'ngc', rotary: 'A', allowedRotaries: ['A', 'B', 'C'], probe: 'G38.2', on: 'M3 $0 S1', off: 'M5 $0',
    dwell: false, setup: ['#<tube_cut>=1'],
  },
  mach: { name: 'Mach3 / Mach4', extension: 'tap', rotary: 'A', allowedRotaries: ['A', 'B', 'C', 'Y'], probe: 'G31', on: 'M3', off: 'M5', dwell: true, setup: [] },
  starfire: {
    name: 'Starfire (SF-2100 / EIA)', extension: 'cnc', rotary: 'A', allowedRotaries: ['A', 'Y', 'B', 'C'], probe: 'G38.2', on: 'M07', off: 'M08',
    dwell: true, setup: [],
  },
};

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

export function defaultMachine() {
  return {
    controller: 'grblhal',
    rotaryWord: 'A',
    rotaryUnits: 'deg',
    rotaryReverse: false,
    units: 'mm',
    chuck: 'left',
    chuckKeepOut: 0,
    safeZ: null,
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
    starfire: {
      model: 'SF-2100C',
      feedMode: 'G94',
      dwellMode: 'G04P',
      lineNumbers: false,
      endCode: 'M30',
      kerfCancel: true,
    },
    head: {
      touchOff: true,
      followHeight: true,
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
