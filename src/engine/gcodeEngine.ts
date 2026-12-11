import { MATERIALS, MILLING_TOOLS, TAP_SPECS } from '../data/latheData';
import {
  ActiveToolConfig,
  AutoCycleType,
  CuttingParams,
  GCodeDiagnostic,
  GCodeParseResult,
  GCodeStep,
  GCodeToolUsage,
  GCodeToolpathSegment,
  IsoToolPreset,
  SavedCncProgram,
  StockConfig,
  ToolPos3D,
} from '../types/lathe';
import { getToolMaxDepthOfCutMm } from './cuttingEngine';

export function formatDiameterMm(d: number): string {
  const rounded = Math.round(d * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function buildToolMagazineLabel(tNumber: number, config: ActiveToolConfig, customName?: string): string {
  const tCode = `T${String(tNumber).padStart(2, '0')}`;
  if (customName && customName.trim()) {
    return `${tCode} · ${customName.trim()}`;
  }
  const dStr = formatDiameterMm(config.diameterMm);
  switch (config.categoryId) {
    case 'fraise_surfacer':
      return `${tCode} · Fraise à surfacer Ø${dStr} Z${config.flutesCount}`;
    case 'fraise_cylindrique':
      return `${tCode} · Fraise cylindrique Ø${dStr} Z${config.flutesCount}`;
    case 'fraise_hemispherique':
      return `${tCode} · Fraise hémisphérique Ø${dStr} Z${config.flutesCount}`;
    case 'fraise_chanfrein':
      return `${tCode} · Fraise à chanfreiner ${config.tipAngleDeg}° Ø${dStr}`;
    case 'foret_helicoidal':
      return `${tCode} · Foret hélicoïdal Ø${dStr}`;
    case 'taraud_machine':
      return `${tCode} · Taraud M${dStr} × ${formatDiameterMm(config.threadPitchMm)}`;
  }
}

export const ISO_TOOL_MAGAZINE: Record<number, IsoToolPreset> = {
  1: {
    tNumber: 1,
    label: 'T01 · Fraise à surfacer Ø40 Z5',
    config: {
      categoryId: 'fraise_surfacer',
      diameterMm: 40,
      flutesCount: 5,
      tipAngleDeg: 45,
      threadPitchMm: 1.5,
      fluteLengthMm: MILLING_TOOLS.fraise_surfacer.usefulCutLengthMm,
      toolStickoutMm: MILLING_TOOLS.fraise_surfacer.defaultStickoutMm,
      coating: 'carbide_tialn',
    },
  },
  2: {
    tNumber: 2,
    label: 'T02 · Fraise cylindrique Ø12 Z4',
    config: {
      categoryId: 'fraise_cylindrique',
      diameterMm: 12,
      flutesCount: 4,
      tipAngleDeg: 90,
      threadPitchMm: 1.5,
      fluteLengthMm: MILLING_TOOLS.fraise_cylindrique.usefulCutLengthMm,
      toolStickoutMm: MILLING_TOOLS.fraise_cylindrique.defaultStickoutMm,
      coating: 'carbide_tialn',
    },
  },
  3: {
    tNumber: 3,
    label: 'T03 · Fraise cylindrique Ø10 Z4',
    config: {
      categoryId: 'fraise_cylindrique',
      diameterMm: 10,
      flutesCount: 4,
      tipAngleDeg: 90,
      threadPitchMm: 1.5,
      fluteLengthMm: MILLING_TOOLS.fraise_cylindrique.usefulCutLengthMm,
      toolStickoutMm: MILLING_TOOLS.fraise_cylindrique.defaultStickoutMm,
      coating: 'carbide_tialn',
    },
  },
  4: {
    tNumber: 4,
    label: 'T04 · Fraise cylindrique Ø6 Z3',
    config: {
      categoryId: 'fraise_cylindrique',
      diameterMm: 6,
      flutesCount: 3,
      tipAngleDeg: 90,
      threadPitchMm: 1.5,
      fluteLengthMm: 18,
      toolStickoutMm: 28,
      coating: 'carbide_tialn',
    },
  },
  5: {
    tNumber: 5,
    label: 'T05 · Fraise hémisphérique Ø10 Z2',
    config: {
      categoryId: 'fraise_hemispherique',
      diameterMm: 10,
      flutesCount: 2,
      tipAngleDeg: 180,
      threadPitchMm: 1.5,
      fluteLengthMm: MILLING_TOOLS.fraise_hemispherique.usefulCutLengthMm,
      toolStickoutMm: MILLING_TOOLS.fraise_hemispherique.defaultStickoutMm,
      coating: 'carbide_tialn',
    },
  },
  6: {
    tNumber: 6,
    label: 'T06 · Fraise à chanfreiner 90° Ø12',
    config: {
      categoryId: 'fraise_chanfrein',
      diameterMm: 12,
      flutesCount: 3,
      tipAngleDeg: 90,
      threadPitchMm: 1.5,
      fluteLengthMm: MILLING_TOOLS.fraise_chanfrein.usefulCutLengthMm,
      toolStickoutMm: MILLING_TOOLS.fraise_chanfrein.defaultStickoutMm,
      coating: 'carbide_tialn',
    },
  },
  7: {
    tNumber: 7,
    label: 'T07 · Foret hélicoïdal Ø8.5 (M10)',
    config: {
      categoryId: 'foret_helicoidal',
      diameterMm: 8.5,
      flutesCount: 2,
      tipAngleDeg: 118,
      threadPitchMm: 1.5,
      fluteLengthMm: MILLING_TOOLS.foret_helicoidal.usefulCutLengthMm,
      toolStickoutMm: MILLING_TOOLS.foret_helicoidal.defaultStickoutMm,
      coating: 'carbide_tin',
    },
  },
  8: {
    tNumber: 8,
    label: 'T08 · Taraud machine M10 × 1.5',
    config: {
      categoryId: 'taraud_machine',
      diameterMm: 10,
      flutesCount: 3,
      tipAngleDeg: 60,
      threadPitchMm: 1.5,
      fluteLengthMm: MILLING_TOOLS.taraud_machine.usefulCutLengthMm,
      toolStickoutMm: MILLING_TOOLS.taraud_machine.defaultStickoutMm,
      coating: 'hss',
    },
  },
  9: {
    tNumber: 9,
    label: 'T09 · Foret hélicoïdal Ø6.8 (M8)',
    config: {
      categoryId: 'foret_helicoidal',
      diameterMm: 6.8,
      flutesCount: 2,
      tipAngleDeg: 118,
      threadPitchMm: 1.25,
      fluteLengthMm: MILLING_TOOLS.foret_helicoidal.usefulCutLengthMm,
      toolStickoutMm: MILLING_TOOLS.foret_helicoidal.defaultStickoutMm,
      coating: 'carbide_tin',
    },
  },
  10: {
    tNumber: 10,
    label: 'T10 · Taraud machine M8 × 1.25',
    config: {
      categoryId: 'taraud_machine',
      diameterMm: 8,
      flutesCount: 3,
      tipAngleDeg: 60,
      threadPitchMm: 1.25,
      fluteLengthMm: MILLING_TOOLS.taraud_machine.usefulCutLengthMm,
      toolStickoutMm: MILLING_TOOLS.taraud_machine.defaultStickoutMm,
      coating: 'hss',
    },
  },
  11: {
    tNumber: 11,
    label: 'T11 · Fraise cylindrique Ø16 Z4',
    config: {
      categoryId: 'fraise_cylindrique',
      diameterMm: 16,
      flutesCount: 4,
      tipAngleDeg: 90,
      threadPitchMm: 1.5,
      fluteLengthMm: 32,
      toolStickoutMm: 42,
      coating: 'carbide_tialn',
    },
  },
  12: {
    tNumber: 12,
    label: 'T12 · Fraise hémisphérique Ø8 Z2',
    config: {
      categoryId: 'fraise_hemispherique',
      diameterMm: 8,
      flutesCount: 2,
      tipAngleDeg: 180,
      threadPitchMm: 1.5,
      fluteLengthMm: 20,
      toolStickoutMm: 34,
      coating: 'carbide_tialn',
    },
  },
};

export const ISO_TOOL_LIST: IsoToolPreset[] = Object.values(ISO_TOOL_MAGAZINE);

interface ParsedWord {
  letter: string;
  value: number;
}

function stripCommentsAndParseWords(rawLine: string): {
  words: ParsedWord[];
  commentText: string;
  skippedBlock: boolean;
  isProgramDelimiter: boolean;
} {
  let text = rawLine.trim();
  if (!text) {
    return { words: [], commentText: '', skippedBlock: false, isProgramDelimiter: false };
  }
  if (text === '%') {
    return { words: [], commentText: '', skippedBlock: false, isProgramDelimiter: true };
  }
  if (text.startsWith('/')) {
    return { words: [], commentText: text, skippedBlock: true, isProgramDelimiter: false };
  }

  const comments: string[] = [];
  // Extract (...) comments
  text = text.replace(/\(([^)]*)\)/g, (_, inner) => {
    comments.push(inner.trim());
    return ' ';
  });
  // Extract ;... comments
  const semiIdx = text.indexOf(';');
  if (semiIdx >= 0) {
    comments.push(text.slice(semiIdx + 1).trim());
    text = text.slice(0, semiIdx);
  }

  const words: ParsedWord[] = [];
  // Match standard ISO words: letter followed by optional sign & digits/decimal
  const regex = /([A-Za-z])\s*([+-]?(?:\d+\.?\d*|\.\d+))/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const letter = match[1].toUpperCase();
    const val = parseFloat(match[2]);
    if (!Number.isNaN(val)) {
      words.push({ letter, value: val });
    }
  }

  // Handle standalone O0001 if regex missed or kept as O word
  return {
    words,
    commentText: comments.join(' '),
    skippedBlock: false,
    isProgramDelimiter: false,
  };
}

function sampleArcPoints(
  from: ToolPos3D,
  to: ToolPos3D,
  clockwise: boolean,
  iVal: number | undefined,
  jVal: number | undefined,
  rVal: number | undefined
): { points: ToolPos3D[]; error?: string } {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  let cx = from.x;
  let cy = from.y;

  if (iVal !== undefined || jVal !== undefined) {
    cx = from.x + (iVal ?? 0);
    cy = from.y + (jVal ?? 0);
  } else if (rVal !== undefined) {
    const chord = Math.hypot(dx, dy);
    if (chord < 1e-5) {
      return {
        points: [to],
        error: 'Arc G02/G03 avec R impossible lorsque départ = arrivée (utilisez I et J pour un cercle complet).',
      };
    }
    const rAbs = Math.abs(rVal);
    if (chord > 2 * rAbs + 0.02) {
      return {
        points: [to],
        error: `Rayon R=${rAbs.toFixed(2)} mm trop court pour la corde (${chord.toFixed(2)} mm).`,
      };
    }
    const h = Math.sqrt(Math.max(0, rAbs * rAbs - (chord * chord) / 4));
    const mx = (from.x + to.x) / 2;
    const my = (from.y + to.y) / 2;
    const ux = -dy / chord;
    const uy = dx / chord;
    // Choose center sign matching CW/CCW and R sign (R>0 minor arc, R<0 major arc)
    const sign = (clockwise ? -1 : 1) * (rVal >= 0 ? 1 : -1);
    cx = mx + sign * h * ux;
    cy = my + sign * h * uy;
  } else {
    return {
      points: [to],
      error: 'Arc G02/G03 incomplet : précisez I/J ou R.',
    };
  }

  const r1 = Math.hypot(from.x - cx, from.y - cy);
  const r2 = Math.hypot(to.x - cx, to.y - cy);
  if (r1 < 1e-4) {
    return { points: [to], error: 'Rayon d’arc nul.' };
  }
  if (Math.abs(r1 - r2) > 0.35) {
    return {
      points: [to],
      error: `Centre I/J incohérent : rayon départ (${r1.toFixed(2)}) ≠ rayon arrivée (${r2.toFixed(2)}).`,
    };
  }

  const startAngle = Math.atan2(from.y - cy, from.x - cx);
  const endAngle = Math.atan2(to.y - cy, to.x - cx);
  let sweep = endAngle - startAngle;

  const isFullCircle = Math.hypot(dx, dy) < 1e-3 && (iVal !== undefined || jVal !== undefined);
  if (isFullCircle) {
    sweep = clockwise ? -Math.PI * 2 : Math.PI * 2;
  } else if (clockwise) {
    if (sweep >= 0) sweep -= Math.PI * 2;
  } else {
    if (sweep <= 0) sweep += Math.PI * 2;
  }

  const arcLen = Math.abs(sweep) * r1;
  const segCount = Math.max(8, Math.min(96, Math.ceil(arcLen / 0.8)));
  const points: ToolPos3D[] = [];
  for (let s = 1; s <= segCount; s++) {
    const t = s / segCount;
    const ang = startAngle + sweep * t;
    const rad = r1 + (r2 - r1) * t;
    points.push({
      x: cx + Math.cos(ang) * rad,
      y: cy + Math.sin(ang) * rad,
      z: from.z + (to.z - from.z) * t,
    });
  }
  return { points };
}

export function parseGCodeProgram(
  code: string,
  initialTool: ActiveToolConfig,
  stock: StockConfig,
  initialParams: CuttingParams,
  startPos: ToolPos3D = { x: 0, y: 0, z: 20 },
  toolMagazine: Record<number, IsoToolPreset> = ISO_TOOL_MAGAZINE
): GCodeParseResult {
  const lines = code.split(/\r?\n/);
  const steps: GCodeStep[] = [];
  const segments: GCodeToolpathSegment[] = [];
  const diagnostics: GCodeDiagnostic[] = [];
  const toolsUsedMap = new Map<number, GCodeToolUsage>();

  let curPos: ToolPos3D = { ...startPos };
  let activeTool: ActiveToolConfig = { ...initialTool };
  let selectedT = 2;
  let motionMode: 0 | 1 | 2 | 3 = 0; // G00, G01, G02, G03
  let cannedMode: 0 | 81 | 82 | 83 | 84 = 0;
  let cannedR = 3;
  let cannedZ = -10;
  let cannedQ = 5;
  let cannedP = 0;
  let retractMode: 98 | 99 = 98;
  let initialCannedZ = startPos.z;

  let absoluteMode = true; // G90
  let unitScale = 1; // G21 = mm, G20 = 25.4
  let feedMmMin = Math.max(80, initialParams.spindleRpm * initialTool.flutesCount * initialParams.feedPerToothMm);
  let spindleRpm = initialParams.spindleRpm;
  let spindleOn = false;
  let coolantOn = false;

  let stepId = 1;
  let rapidDistanceMm = 0;
  let feedDistanceMm = 0;
  let estimatedSeconds = 0;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  const updateBounds = (p: ToolPos3D) => {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  };

  const pushMotionStep = (
    lineIndex: number,
    rawLine: string,
    kind: 'rapid' | 'linear' | 'arc_cw' | 'arc_ccw',
    from: ToolPos3D,
    to: ToolPos3D,
    stepFeed: number,
    arcPoints?: ToolPos3D[]
  ) => {
    const pts = arcPoints ?? [to];
    let dist = 0;
    let prev = from;
    for (const pt of pts) {
      dist += Math.hypot(pt.x - prev.x, pt.y - prev.y, pt.z - prev.z);
      updateBounds(pt);
      prev = pt;
    }
    updateBounds(from);

    if (kind === 'rapid') {
      rapidDistanceMm += dist;
      estimatedSeconds += dist / 80; // ~4800 mm/min rapid sim
    } else {
      feedDistanceMm += dist;
      estimatedSeconds += (dist / Math.max(20, stepFeed)) * 60;
    }

    steps.push({
      id: stepId++,
      lineIndex,
      rawLine,
      kind,
      from: { ...from },
      to: { ...to },
      points: arcPoints,
      feedMmMin: stepFeed,
    });

    if (dist > 0.001) {
      segments.push({
        lineIndex,
        kind: kind === 'rapid' ? 'rapid' : 'feed',
        points: [{ ...from }, ...pts],
      });
    }
  };

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const rawLine = lines[lineIndex];
    const lineNumber = lineIndex + 1;
    const parsed = stripCommentsAndParseWords(rawLine);

    if (parsed.isProgramDelimiter || parsed.skippedBlock || parsed.words.length === 0) {
      continue;
    }

    const gCodes: number[] = [];
    const mCodes: number[] = [];
    let hasX = false;
    let hasY = false;
    let hasZ = false;
    let wordX = 0;
    let wordY = 0;
    let wordZ = 0;
    let wordI: number | undefined;
    let wordJ: number | undefined;
    let wordR: number | undefined;
    let wordQ: number | undefined;
    let wordP: number | undefined;
    let wordF: number | undefined;
    let wordS: number | undefined;
    let wordT: number | undefined;

    for (const w of parsed.words) {
      switch (w.letter) {
        case 'N':
        case 'O':
        case 'H':
        case 'D':
          break;
        case 'G':
          gCodes.push(Math.round(w.value * 10) / 10);
          break;
        case 'M':
          mCodes.push(Math.round(w.value));
          break;
        case 'X':
          hasX = true;
          wordX = w.value * unitScale;
          break;
        case 'Y':
          hasY = true;
          wordY = w.value * unitScale;
          break;
        case 'Z':
          hasZ = true;
          wordZ = w.value * unitScale;
          break;
        case 'I':
          wordI = w.value * unitScale;
          break;
        case 'J':
          wordJ = w.value * unitScale;
          break;
        case 'R':
          wordR = w.value * unitScale;
          break;
        case 'Q':
          wordQ = Math.abs(w.value * unitScale);
          break;
        case 'P':
          wordP = w.value;
          break;
        case 'F':
          wordF = w.value * unitScale;
          break;
        case 'S':
          wordS = w.value;
          break;
        case 'T':
          wordT = Math.round(w.value);
          break;
        default:
          diagnostics.push({
            lineNumber,
            level: 'warning',
            message: `Mot ISO "${w.letter}${w.value}" ignoré.`,
          });
      }
    }

    if (wordT !== undefined) {
      selectedT = wordT;
    }
    if (wordS !== undefined && wordS > 0) {
      spindleRpm = Math.max(100, Math.min(12000, wordS));
    }
    if (wordF !== undefined && wordF > 0) {
      feedMmMin = Math.max(10, Math.min(8000, wordF));
    }

    // Handle M-codes before or with motion
    let endProgram = false;
    for (const m of mCodes) {
      if (m === 6) {
        const preset = toolMagazine[selectedT];
        if (preset) {
          activeTool = { ...preset.config };
          toolsUsedMap.set(selectedT, preset);
          steps.push({
            id: stepId++,
            lineIndex,
            rawLine,
            kind: 'tool_change',
            from: { ...curPos },
            to: { ...curPos },
            feedMmMin,
            toolSwitch: { ...preset.config },
            toolNumber: selectedT,
            toolLabel: preset.label,
          });
        } else {
          diagnostics.push({
            lineNumber,
            level: 'warning',
            message: `Outil T${String(selectedT).padStart(2, '0')} absent de votre magasin : outil courant conservé.`,
          });
        }
      } else if (m === 3 || m === 4) {
        spindleOn = true;
        steps.push({
          id: stepId++,
          lineIndex,
          rawLine,
          kind: 'spindle',
          from: { ...curPos },
          to: { ...curPos },
          feedMmMin,
          spindleRpm,
          spindleOn: true,
        });
      } else if (m === 5) {
        spindleOn = false;
        steps.push({
          id: stepId++,
          lineIndex,
          rawLine,
          kind: 'spindle',
          from: { ...curPos },
          to: { ...curPos },
          feedMmMin,
          spindleRpm,
          spindleOn: false,
        });
      } else if (m === 8 || m === 7) {
        coolantOn = true;
        steps.push({
          id: stepId++,
          lineIndex,
          rawLine,
          kind: 'coolant',
          from: { ...curPos },
          to: { ...curPos },
          feedMmMin,
          coolantOn: true,
        });
      } else if (m === 9) {
        coolantOn = false;
        steps.push({
          id: stepId++,
          lineIndex,
          rawLine,
          kind: 'coolant',
          from: { ...curPos },
          to: { ...curPos },
          feedMmMin,
          coolantOn: false,
        });
      } else if (m === 0 || m === 1) {
        steps.push({
          id: stepId++,
          lineIndex,
          rawLine,
          kind: 'stop',
          from: { ...curPos },
          to: { ...curPos },
          feedMmMin,
        });
      } else if (m === 2 || m === 30) {
        spindleOn = false;
        coolantOn = false;
        endProgram = true;
        steps.push({
          id: stepId++,
          lineIndex,
          rawLine,
          kind: 'end',
          from: { ...curPos },
          to: { ...curPos },
          feedMmMin,
          spindleOn: false,
          coolantOn: false,
        });
      } else {
        diagnostics.push({
          lineNumber,
          level: 'info',
          message: `Code M${String(m).padStart(2, '0')} reconnu sans action spécifique.`,
        });
      }
    }

    let triggeredDwell = false;
    let triggeredG28 = false;
    let newCannedTrigger = false;

    for (const g of gCodes) {
      if (g === 0) {
        motionMode = 0;
        cannedMode = 0;
      } else if (g === 1) {
        motionMode = 1;
        cannedMode = 0;
      } else if (g === 2) {
        motionMode = 2;
        cannedMode = 0;
      } else if (g === 3) {
        motionMode = 3;
        cannedMode = 0;
      } else if (g === 4) {
        triggeredDwell = true;
      } else if (g === 17) {
        // XY plane
      } else if (g === 18 || g === 19) {
        diagnostics.push({
          lineNumber,
          level: 'warning',
          message: `Plan G${g} détecté : l’interpolation circulaire 3D est simulée dans le plan XY (G17).`,
        });
      } else if (g === 20) {
        unitScale = 25.4;
      } else if (g === 21) {
        unitScale = 1;
      } else if (g === 28) {
        triggeredG28 = true;
      } else if (g === 40 || g === 41 || g === 42 || g === 43 || g === 49 || g === 94 || g === 95) {
        // Modal compensation/feed headers accepted cleanly
      } else if (g >= 54 && g <= 59) {
        // Work coordinate offset accepted (G54 = corner top of stock)
      } else if (g === 80) {
        cannedMode = 0;
      } else if (g === 81 || g === 82 || g === 83 || g === 84) {
        cannedMode = g;
        newCannedTrigger = true;
        initialCannedZ = curPos.z;
        if (wordR !== undefined) cannedR = absoluteMode ? wordR : curPos.z + wordR;
        if (hasZ) cannedZ = absoluteMode ? wordZ : curPos.z + wordZ;
        if (wordQ !== undefined && wordQ > 0.2) cannedQ = wordQ;
        if (wordP !== undefined) cannedP = wordP > 20 ? wordP / 1000 : wordP;
      } else if (g === 90) {
        absoluteMode = true;
      } else if (g === 91) {
        absoluteMode = false;
      } else if (g === 98) {
        retractMode = 98;
      } else if (g === 99) {
        retractMode = 99;
      } else {
        diagnostics.push({
          lineNumber,
          level: 'warning',
          message: `Code G${g} non standard ou non supporté.`,
        });
      }
    }

    if (triggeredDwell) {
      const sec = Math.min(5, Math.max(0.1, (wordP ?? 0.5) > 20 ? (wordP ?? 500) / 1000 : (wordP ?? 0.5)));
      estimatedSeconds += sec;
      steps.push({
        id: stepId++,
        lineIndex,
        rawLine,
        kind: 'dwell',
        from: { ...curPos },
        to: { ...curPos },
        feedMmMin,
        dwellSec: sec,
      });
    }

    if (triggeredG28) {
      const safeZ = Math.max(curPos.z, 25);
      const nextPos = {
        x: hasX ? (absoluteMode ? wordX : curPos.x + wordX) : curPos.x,
        y: hasY ? (absoluteMode ? wordY : curPos.y + wordY) : curPos.y,
        z: hasZ ? (absoluteMode ? wordZ : curPos.z + wordZ) : safeZ,
      };
      if (nextPos.z > curPos.z) {
        pushMotionStep(lineIndex, rawLine, 'rapid', curPos, { ...curPos, z: nextPos.z }, feedMmMin);
        curPos = { ...curPos, z: nextPos.z };
      }
      if (nextPos.x !== curPos.x || nextPos.y !== curPos.y) {
        pushMotionStep(lineIndex, rawLine, 'rapid', curPos, nextPos, feedMmMin);
        curPos = nextPos;
      }
      continue;
    }

    if (cannedMode !== 0 && (newCannedTrigger || hasX || hasY || hasZ)) {
      if (!newCannedTrigger) {
        if (wordR !== undefined) cannedR = absoluteMode ? wordR : curPos.z + wordR;
        if (hasZ) cannedZ = absoluteMode ? wordZ : curPos.z + wordZ;
        if (wordQ !== undefined && wordQ > 0.2) cannedQ = wordQ;
      }

      const targetX = hasX ? (absoluteMode ? wordX : curPos.x + wordX) : curPos.x;
      const targetY = hasY ? (absoluteMode ? wordY : curPos.y + wordY) : curPos.y;
      const retractZ = retractMode === 98 ? Math.max(initialCannedZ, cannedR, 14) : cannedR;

      // Move to XY at safe Z
      if (curPos.z < retractZ - 0.05) {
        const up = { x: curPos.x, y: curPos.y, z: retractZ };
        pushMotionStep(lineIndex, rawLine, 'rapid', curPos, up, feedMmMin);
        curPos = up;
      }
      if (Math.hypot(targetX - curPos.x, targetY - curPos.y) > 0.01) {
        const xy = { x: targetX, y: targetY, z: curPos.z };
        pushMotionStep(lineIndex, rawLine, 'rapid', curPos, xy, feedMmMin);
        curPos = xy;
      }
      if (Math.abs(curPos.z - cannedR) > 0.01) {
        const rPlane = { x: targetX, y: targetY, z: cannedR };
        pushMotionStep(lineIndex, rawLine, 'rapid', curPos, rPlane, feedMmMin);
        curPos = rPlane;
      }

      if (cannedMode === 83) {
        const q = Math.max(1, cannedQ);
        let zCur = cannedR;
        while (zCur > cannedZ + 0.01) {
          const nextZ = Math.max(cannedZ, zCur - q);
          const plunge = { x: targetX, y: targetY, z: nextZ };
          pushMotionStep(lineIndex, rawLine, 'linear', curPos, plunge, feedMmMin);
          curPos = plunge;
          if (nextZ > cannedZ + 0.01) {
            const chipClear = { x: targetX, y: targetY, z: cannedR };
            pushMotionStep(lineIndex, rawLine, 'rapid', curPos, chipClear, feedMmMin);
            curPos = chipClear;
          }
          zCur = nextZ;
        }
      } else {
        const bottom = { x: targetX, y: targetY, z: cannedZ };
        const tapFeed =
          cannedMode === 84
            ? Math.max(40, spindleRpm * (activeTool.threadPitchMm || 1.5))
            : feedMmMin;
        pushMotionStep(lineIndex, rawLine, 'linear', curPos, bottom, tapFeed);
        curPos = bottom;

        if (cannedMode === 82 && cannedP > 0) {
          steps.push({
            id: stepId++,
            lineIndex,
            rawLine,
            kind: 'dwell',
            from: { ...curPos },
            to: { ...curPos },
            feedMmMin,
            dwellSec: cannedP,
          });
        }
      }

      const backPos = { x: targetX, y: targetY, z: retractZ };
      pushMotionStep(
        lineIndex,
        rawLine,
        cannedMode === 84 ? 'linear' : 'rapid',
        curPos,
        backPos,
        cannedMode === 84 ? feedMmMin * 1.2 : feedMmMin
      );
      curPos = backPos;
    } else if (hasX || hasY || hasZ || wordI !== undefined || wordJ !== undefined) {
      const target: ToolPos3D = {
        x: hasX ? (absoluteMode ? wordX : curPos.x + wordX) : curPos.x,
        y: hasY ? (absoluteMode ? wordY : curPos.y + wordY) : curPos.y,
        z: hasZ ? (absoluteMode ? wordZ : curPos.z + wordZ) : curPos.z,
      };

      // Warn if rapid G00 plunges directly inside stock volume
      if (
        motionMode === 0 &&
        target.z < -0.2 &&
        target.z < curPos.z &&
        target.x >= 0 &&
        target.x <= stock.lengthXMm &&
        target.y >= 0 &&
        target.y <= stock.widthYMm
      ) {
        diagnostics.push({
          lineNumber,
          level: 'warning',
          message: `Plongée en avance rapide G00 à Z=${target.z.toFixed(1)} mm : utilisez G01 pour engager la matière.`,
        });
      }

      if (motionMode === 2 || motionMode === 3) {
        const cw = motionMode === 2;
        const arc = sampleArcPoints(curPos, target, cw, wordI, wordJ, wordR);
        if (arc.error) {
          diagnostics.push({
            lineNumber,
            level: 'error',
            message: arc.error,
          });
        }
        pushMotionStep(
          lineIndex,
          rawLine,
          cw ? 'arc_cw' : 'arc_ccw',
          curPos,
          target,
          feedMmMin,
          arc.points
        );
        curPos = target;
      } else {
        pushMotionStep(
          lineIndex,
          rawLine,
          motionMode === 0 ? 'rapid' : 'linear',
          curPos,
          target,
          feedMmMin
        );
        curPos = target;
      }

      if (!spindleOn && target.z < -0.2 && target.x >= 0 && target.x <= stock.lengthXMm && target.y >= 0 && target.y <= stock.widthYMm) {
        diagnostics.push({
          lineNumber,
          level: 'warning',
          message: 'Mouvement en matière sans broche active (M03/M04 manquant).',
        });
      }
    }

    if (endProgram) {
      break;
    }
  }

  if (steps.length === 0) {
    diagnostics.push({
      lineNumber: 1,
      level: 'info',
      message: 'Aucune instruction ISO de déplacement détectée.',
    });
  } else {
    if (minZ < -stock.heightZMm) {
      diagnostics.push({
        lineNumber: 1,
        level: 'warning',
        message: `Z minimum (${minZ.toFixed(1)} mm) dépasse l'épaisseur du brut (${stock.heightZMm} mm).`,
      });
    }
    const jawTopZ = -stock.heightZMm + stock.viseClampingHeightMm;
    if (minZ < jawTopZ && (minY < 0 || maxY > stock.widthYMm)) {
      diagnostics.push({
        lineNumber: 1,
        level: 'warning',
        message: `Attention : trajectoire hors pièce (Y<0 ou Y>${stock.widthYMm}) sous le niveau des mors (Z<${jawTopZ.toFixed(1)} mm).`,
      });
    }
  }

  return {
    steps,
    segments,
    diagnostics,
    toolsUsed: Array.from(toolsUsedMap.values()),
    estimatedSeconds,
    rapidDistanceMm,
    feedDistanceMm,
    bounds: {
      minX: Number.isFinite(minX) ? minX : 0,
      maxX: Number.isFinite(maxX) ? maxX : 0,
      minY: Number.isFinite(minY) ? minY : 0,
      maxY: Number.isFinite(maxY) ? maxY : 0,
      minZ: Number.isFinite(minZ) ? minZ : 0,
      maxZ: Number.isFinite(maxZ) ? maxZ : 0,
    },
    hasErrors: diagnostics.some((d) => d.level === 'error'),
  };
}

export function generateGCodeFromCycle(
  type: AutoCycleType,
  stock: StockConfig,
  tool: ActiveToolConfig,
  params: CuttingParams
): { name: string; description: string; gcode: string } {
  const L = stock.lengthXMm;
  const W = stock.widthYMm;
  const rpm = Math.round(params.spindleRpm);
  const feed = Math.max(120, Math.round(rpm * tool.flutesCount * params.feedPerToothMm));
  const ap = Math.min(params.axialDepthApMm, getToolMaxDepthOfCutMm(tool, stock.materialId));
  const matName = MATERIALS[stock.materialId].name;

  if (type === 'surfacage') {
    const zCut = -Math.min(2.0, ap);
    const stepY = 26;
    const lines: string[] = [
      '%',
      'O1001 (SURFACAGE PLAN Z)',
      `(BRUT ${L}x${W}x${stock.heightZMm} MM - ${matName})`,
      'G21 G90 G17 G54',
      'T01 M06 (FRAISE A SURFACER D40)',
      `S${Math.min(2400, rpm)} M03`,
      params.coolantOn ? 'M08' : '(ARROSAGE COUPE)',
      'G00 X-24.0 Y16.0 Z15.0',
      `G01 Z${zCut.toFixed(2)} F${Math.round(feed * 0.6)}`,
    ];
    let dirRight = true;
    for (let y = 16; y <= W - 12 + stepY * 0.5; y += stepY) {
      const yc = Math.min(W - 12, y);
      lines.push(`G01 X${(dirRight ? L + 24 : -24).toFixed(1)} Y${yc.toFixed(1)} F${feed}`);
      if (yc < W - 12) {
        const nextY = Math.min(W - 12, yc + stepY);
        lines.push(`G01 Y${nextY.toFixed(1)} F${Math.round(feed * 0.8)}`);
      }
      dirRight = !dirRight;
    }
    lines.push('G00 Z20.0', 'M09', 'M05', 'M30', '%');
    return {
      name: 'Surfaçage plan ISO (T01)',
      description: `Surfaçage automatique du brut ${L}×${W} mm en ${matName}.`,
      gcode: lines.join('\n'),
    };
  }

  if (type === 'rainure_x') {
    const zCut = -Math.min(4.0, ap * 1.2);
    const yMid = (W / 2).toFixed(1);
    return {
      name: 'Rainure droite axe X (T03)',
      description: `Rainure débouchante partielle D10 le long de X à Y=${yMid} mm.`,
      gcode: [
        '%',
        'O1002 (RAINURE AXE X)',
        `(BRUT ${L}x${W}x${stock.heightZMm} MM - ${matName})`,
        'G21 G90 G17 G54',
        'T03 M06 (FRAISE CYLINDRIQUE D10)',
        `S${rpm} M03`,
        'M08',
        `G00 X18.0 Y${yMid} Z12.0`,
        'G00 Z2.0',
        `G01 Z${zCut.toFixed(2)} F${Math.round(feed * 0.4)}`,
        `G01 X${(L - 18).toFixed(1)} F${feed}`,
        'G00 Z15.0',
        'M09',
        'M05',
        'M30',
        '%',
      ].join('\n'),
    };
  }

  if (type === 'poche_rect') {
    const zCut = -Math.min(4.5, Math.max(2.5, ap));
    const cx = L / 2;
    const cy = W / 2;
    const x1 = Math.max(22, L * 0.25);
    const x2 = Math.min(L - 22, L * 0.75);
    const y1 = Math.max(16, W * 0.25);
    const y2 = Math.min(W - 16, W * 0.75);
    return {
      name: 'Poche rectangulaire (T02)',
      description: 'Évidement de poche rectangulaire à fond plat en spirale.',
      gcode: [
        '%',
        'O1003 (POCHE RECTANGULAIRE)',
        `(BRUT ${L}x${W}x${stock.heightZMm} MM - ${matName})`,
        'G21 G90 G17 G54',
        'T02 M06 (FRAISE CYLINDRIQUE D12)',
        `S${rpm} M03`,
        'M08',
        `G00 X${cx.toFixed(1)} Y${cy.toFixed(1)} Z12.0`,
        `G01 Z${zCut.toFixed(2)} F${Math.round(feed * 0.35)}`,
        `G01 X${(cx - 10).toFixed(1)} F${feed}`,
        `G01 Y${(cy + 8).toFixed(1)}`,
        `G01 X${(cx + 10).toFixed(1)}`,
        `G01 Y${(cy - 8).toFixed(1)}`,
        `G01 X${(cx - 10).toFixed(1)}`,
        `G01 X${x1.toFixed(1)} Y${y1.toFixed(1)}`,
        `G01 X${x2.toFixed(1)}`,
        `G01 Y${y2.toFixed(1)}`,
        `G01 X${x1.toFixed(1)}`,
        `G01 Y${y1.toFixed(1)}`,
        'G00 Z16.0',
        'M09',
        'M05',
        'M30',
        '%',
      ].join('\n'),
    };
  }

  if (type === 'percage_taraudage') {
    const h1x = Math.max(18, L * 0.2).toFixed(1);
    const h1y = Math.max(15, W * 0.22).toFixed(1);
    const h2x = Math.min(L - 18, L * 0.8).toFixed(1);
    const h2y = Math.min(W - 15, W * 0.78).toFixed(1);
    const drillZ = -Math.min(stock.heightZMm - 4, 20);
    const tapZ = drillZ + 4;
    return {
      name: 'Perçage G83 + Taraudage G84',
      description: 'Cycle débourrage Ø8.5 (G83) suivi du taraudage M10×1.5 (G84).',
      gcode: [
        '%',
        'O1004 (PERCAGE ET TARAUDAGE M10)',
        'G21 G90 G17 G54',
        'T07 M06 (FORET D8.5 AVANT-TROU M10)',
        'S1800 M03',
        'M08',
        'G00 Z16.0',
        `G83 X${h1x} Y${h1y} Z${drillZ.toFixed(1)} R2.0 Q5.0 F160`,
        `X${h2x} Y${h2y}`,
        'G80',
        'G00 Z20.0',
        'T08 M06 (TARAUD M10x1.5)',
        'S500 M03',
        `G84 X${h1x} Y${h1y} Z${tapZ.toFixed(1)} R3.0 F750`,
        `X${h2x} Y${h2y}`,
        'G80',
        'G00 Z20.0',
        'M09',
        'M05',
        'M30',
        '%',
      ].join('\n'),
    };
  }

  // piece_complete
  const cx = (L / 2).toFixed(1);
  const cy = (W / 2).toFixed(1);
  const hAx = Math.max(16, L * 0.16).toFixed(1);
  const hBx = Math.min(L - 16, L * 0.84).toFixed(1);
  return {
    name: 'Pièce multi-outils complète',
    description: 'Surfaçage + poche centrale + rainure boule + perçages Ø8.5.',
    gcode: [
      '%',
      'O1005 (PIECE COMPLETE MULTI-OUTILS)',
      'G21 G90 G17 G54',
      'T01 M06 (FRAISE A SURFACER D40)',
      'S1600 M03',
      'M08',
      `G00 X-22.0 Y${(W * 0.35).toFixed(1)} Z12.0`,
      'G01 Z-1.2 F300',
      `G01 X${(L + 22).toFixed(1)} F650`,
      `G01 Y${(W * 0.65).toFixed(1)}`,
      'G01 X-22.0',
      'G00 Z18.0',
      'T02 M06 (FRAISE CYLINDRIQUE D12)',
      'S3200 M03',
      `G00 X${cx} Y${cy} Z16.0`,
      'G01 Z-3.5 F220',
      `G01 X${(L / 2 - 18).toFixed(1)} Y${(W / 2 - 12).toFixed(1)} F520`,
      `G01 X${(L / 2 + 18).toFixed(1)}`,
      `G01 Y${(W / 2 + 12).toFixed(1)}`,
      `G01 X${(L / 2 - 18).toFixed(1)}`,
      `G01 Y${(W / 2 - 12).toFixed(1)}`,
      'G00 Z16.0',
      'T12 M06 (FRAISE BOULE D8)',
      'S4200 M03',
      `G00 X${cx} Y10.0 Z16.0`,
      'G01 Z-2.4 F240',
      `G01 Y${(W - 10).toFixed(1)} F480`,
      'G00 Z16.0',
      'T07 M06 (FORET D8.5)',
      'S1800 M03',
      `G83 X${hAx} Y${cy} Z-18.0 R2.0 Q6.0 F180`,
      `X${hBx} Y${cy}`,
      'G80',
      'G00 Z22.0',
      'M09',
      'M05',
      'M30',
      '%',
    ].join('\n'),
  };
}

export const BUILTIN_GCODE_PROGRAMS: SavedCncProgram[] = [
  {
    id: 'builtin_poche_oblongue',
    name: '01 · Poche oblongue & arcs G02/G03',
    description: 'Interpolation linéaire G01 et circulaire G02/G03 avec rayon R (Fraise D10).',
    updatedAt: '2026-01-01T00:00:00.000Z',
    isBuiltIn: true,
    stock: {
      materialId: 'alu_2017',
      lengthXMm: 120,
      widthYMm: 80,
      heightZMm: 32,
      viseClampingHeightMm: 10,
    },
    gcode: [
      '%',
      'O0001 (POCHE OBLONGUE + ARCS G02/G03)',
      '(ORIGINE G54 : COIN AVANT-GAUCHE, Z0 FACE SUP)',
      'G21 G90 G17 G54',
      'T03 M06 (FRAISE CYLINDRIQUE D10 Z4)',
      'S4200 M03',
      'M08',
      'G00 X35.0 Y40.0 Z15.0',
      'G00 Z2.0',
      'G01 Z-3.0 F220',
      'G01 Y52.0 F650',
      'G01 X85.0',
      'G02 X85.0 Y28.0 R12.0',
      'G01 X35.0',
      'G02 X35.0 Y52.0 R12.0',
      'G01 X40.0 Y40.0',
      'G01 X80.0 Y40.0',
      'G00 Z18.0',
      'M09',
      'M05',
      'M30',
      '%',
    ].join('\n'),
  },
  {
    id: 'builtin_platine_percee',
    name: '02 · Platine surfacée, percée G83 & taraudée G84',
    description: 'Surfaçage T01, perçage débourrage G83 (T07) et taraudage M10 (T08).',
    updatedAt: '2026-01-01T00:00:00.000Z',
    isBuiltIn: true,
    stock: {
      materialId: 'steel_c45',
      lengthXMm: 120,
      widthYMm: 80,
      heightZMm: 32,
      viseClampingHeightMm: 10,
    },
    gcode: [
      '%',
      'O0002 (PLATINE SURFACEE + 2 TROUS M10)',
      'G21 G90 G17 G54',
      'T01 M06 (FRAISE A SURFACER D40)',
      'S1600 M03',
      'M08',
      'G00 X-24.0 Y22.0 Z14.0',
      'G01 Z-1.0 F250',
      'G01 X144.0 F680',
      'G01 Y58.0 F450',
      'G01 X-24.0 F680',
      'G00 Z20.0',
      'T07 M06 (FORET D8.5 AVANT-TROU M10)',
      'S1800 M03',
      'G83 X24.0 Y22.0 Z-18.0 R2.0 Q5.0 F160',
      'X96.0 Y58.0',
      'G80',
      'G00 Z20.0',
      'T08 M06 (TARAUD MACHINE M10x1.5)',
      'S500 M03',
      'G84 X24.0 Y22.0 Z-14.0 R3.0 F750',
      'X96.0 Y58.0',
      'G80',
      'G00 Z22.0',
      'M09',
      'M05',
      'M30',
      '%',
    ].join('\n'),
  },
  {
    id: 'builtin_croix_chanfrein',
    name: '03 · Rainure en croix & chanfrein 45°',
    description: 'Fraisage croisé D10 (T03), poche circulaire G03 (I/J) et chanfrein 90° (T06).',
    updatedAt: '2026-01-01T00:00:00.000Z',
    isBuiltIn: true,
    stock: {
      materialId: 'brass_cu',
      lengthXMm: 120,
      widthYMm: 80,
      heightZMm: 32,
      viseClampingHeightMm: 10,
    },
    gcode: [
      '%',
      'O0003 (CROIX + CERCLE G03 + CHANFREIN)',
      'G21 G90 G17 G54',
      'T03 M06 (FRAISE CYLINDRIQUE D10)',
      'S3600 M03',
      'G00 X20.0 Y40.0 Z14.0',
      'G01 Z-3.5 F240',
      'G01 X100.0 F560',
      'G00 Z10.0',
      'G00 X60.0 Y14.0',
      'G01 Z-3.5 F240',
      'G01 Y66.0 F560',
      'G00 Z12.0',
      'G00 X75.0 Y40.0',
      'G01 Z-3.5 F220',
      'G03 X75.0 Y40.0 I-15.0 J0.0 F520',
      'G00 Z18.0',
      'T06 M06 (FRAISE A CHANFREINER 90 D12)',
      'S3200 M03',
      'G00 X75.0 Y40.0 Z10.0',
      'G01 Z-1.5 F200',
      'G03 X75.0 Y40.0 I-15.0 J0.0 F460',
      'G00 Z20.0',
      'M05',
      'M30',
      '%',
    ].join('\n'),
  },
];

export function formatProgramForExport(
  programName: string,
  gcode: string,
  stock: StockConfig
): string {
  const mat = MATERIALS[stock.materialId];
  const headerComment = `(PROGRAMME: ${programName.toUpperCase()} - BRUT ${stock.lengthXMm}x${stock.widthYMm}x${stock.heightZMm} MM - ${mat.name.toUpperCase()})`;
  const trimmed = gcode.trim();
  if (trimmed.includes('(PROGRAMME:')) {
    return trimmed + '\n';
  }
  const lines = trimmed.split(/\r?\n/);
  if (lines[0]?.trim() === '%') {
    return ['%', headerComment, ...lines.slice(1)].join('\n') + '\n';
  }
  return ['%', headerComment, ...lines, '%'].join('\n') + '\n';
}
