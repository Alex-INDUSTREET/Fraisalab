export type MaterialId = 'steel_c45' | 'alu_2017' | 'brass_cu' | 'inox_316';

export interface WorkpieceMaterial {
  id: MaterialId;
  name: string;
  designation: string;
  densityKgM3: number; // kg/m^3
  elasticModulusGpa: number; // Young's modulus E in GPa
  specificCuttingForceKc: number; // N/mm^2 (kc1.1)
  recommendedVcMin: number; // m/min
  recommendedVcMax: number; // m/min
  recommendedFzMin: number; // mm/tooth
  recommendedFzMax: number; // mm/tooth
  apFactor: number; // Material multiplier for max axial pass ap
  recommendedAeMaxPercent: number; // Recommended max radial engagement (% of D)
  maxSafePowerKw: number; // Power threshold before overload warning
  chipType: 'helical' | 'ribbon' | 'segmented';
  chipDescription: string;
  rawColor: string;
  machinedLight: string;
  machinedMid: string;
  machinedDark: string;
  chipBaseColor: string;
  sparkProne: boolean;
}

export type ToolCategoryId =
  | 'fraise_surfacer'
  | 'fraise_cylindrique'
  | 'fraise_hemispherique'
  | 'fraise_chanfrein'
  | 'foret_helicoidal'
  | 'taraud_machine';

export type CutterProfileCode =
  | 'FACE_MILL'
  | 'FLAT_ENDMILL'
  | 'BALL_ENDMILL'
  | 'CHAMFER_90'
  | 'DRILL_118'
  | 'TAP_ISO';

export interface CutterProfileSpec {
  code: CutterProfileCode;
  name: string;
  tipAngleDeg: number; // e.g. 180 flat, 118 drill, 90 chamfer, 60 thread
  description: string;
  isoLabel: string;
  strengthRating: number; // 1-5
  versatilityRating: number; // 1-5
}

export interface MillingToolSpec {
  id: ToolCategoryId;
  name: string;
  isoCode: string;
  shortRole: string;
  description: string;
  profileCode: CutterProfileCode;
  allowedDiametersMm: number[];
  defaultDiameterMm: number;
  allowedFlutes: number[];
  defaultFlutes: number;
  allowedTipAnglesDeg: number[];
  defaultTipAngleDeg: number;
  usefulCutLengthMm: number;
  minFluteLengthMm: number;
  maxFluteLengthMm: number;
  defaultStickoutMm: number;
  minStickoutMm: number;
  maxStickoutMm: number;
  shankDiameterMm: number;
  supportsLateralCut: boolean; // false for drills & taps in solid material
  requiresPilotHole: boolean; // true for taps
  holderColor: string;
  mainOperations: string[];
  limitationNote: string;
}

export interface ActiveToolConfig {
  categoryId: ToolCategoryId;
  diameterMm: number; // D_outil (5..63 mm)
  flutesCount: number; // Z (2..6 dents)
  tipAngleDeg: number; // κr (45/90 for face mill) or point angle (118/140 for drill, 90 chamfer)
  threadPitchMm: number; // P (for taraud: 0.8, 1.0, 1.25, 1.5, 1.75)
  fluteLengthMm: number; // Longueur de goujure Lc (mm)
  toolStickoutMm: number; // Sortie d'outil hors porte-pince (mm)
  coating: 'carbide_tialn' | 'carbide_tin' | 'hss';
}

export interface StockConfig {
  materialId: MaterialId;
  lengthXMm: number; // X: 40..300 mm (gauche-droite)
  widthYMm: number; // Y: 40..250 mm (avant-arrière)
  heightZMm: number; // Z: 20..200 mm (épaisseur verticale)
  viseClampingHeightMm: number; // Prise en mors: 6..18 mm
}

export interface CuttingParams {
  spindleRpm: number; // N (tr/min)
  feedPerToothMm: number; // fz (mm/dent)
  axialDepthApMm: number; // ap (mm, passe en Z)
  radialStepAePercent: number; // ae (% du diamètre outil, pour cycles auto)
  coolantOn: boolean;
}

export interface ToolPos3D {
  x: number; // Gauche (-) -> Droite (+) en mm (0 = coin gauche brut)
  y: number; // Avant (-) -> Arrière (+) en mm (0 = bord avant brut)
  z: number; // Vertical en mm (0 = face supérieure brute, < 0 = usinage dans la pièce)
}

export interface ChipParticle {
  id: number;
  x: number; // CNC X (mm)
  y: number; // CNC Y (mm)
  z: number; // CNC Z (mm, vertical)
  vx: number;
  vy: number;
  vz: number;
  angle: number;
  angularVel: number;
  size: number;
  curlRadius: number;
  shape: 'spiral' | 'ribbon' | 'fragment' | 'spark';
  color: string;
  alpha: number;
  settled: boolean;
  age: number;
}

export type CollisionTarget =
  | 'vise_jaws'
  | 'table_bed'
  | 'spindle_holder'
  | 'shank_depth'
  | 'lateral_drill_tap'
  | 'tap_no_pilot_hole'
  | 'overload_ap';

export interface CollisionInfo {
  target: CollisionTarget;
  contactX: number;
  contactY: number;
  contactZ: number;
  message: string;
}

export interface AxisZeroOffset {
  xMm: number | null;
  yMm: number | null;
  zMm: number | null;
}

export interface DrilledHoleRecord {
  x: number;
  y: number;
  diameterMm: number;
  depthMm: number;
  tappedPitchMm: number | null;
}

export interface MachiningMetrics {
  cuttingSpeedVc: number; // m/min
  feedRateVfMmMin: number; // Vf = N * Z * fz (mm/min)
  effectiveApMm: number; // passe axiale Z actuelle (mm)
  effectiveAeMm: number; // engagement radial XY (mm)
  mrrCm3Min: number; // Débit Q = (ap * ae * Vf) / 1000 (cm³/min)
  cuttingForceN: number; // Effort tangentiel Fc (N)
  cuttingPowerKw: number; // Puissance Pc (kW)
  toolOverhangRatioLD: number; // L_sortie / D_outil
  toolDeflectionMm: number; // Flèche outil (mm)
  stabilityStatus: 'nominal' | 'warning' | 'critical';
  stabilityLabel: string;
  chipRegimeLabel: string;
  totalRemovedCm3: number;
  totalRemovedGrams: number;
  removedPercent: number;
  isCuttingNow: boolean;
  collisionWarning: string | null;
  activeCollision: CollisionInfo | null;
  toolMaxApMm: number;
  passAlert: {
    level: 'nominal' | 'warning' | 'critical';
    message: string;
  } | null;
}

export interface MillAnatomyPart {
  id: string;
  number: string;
  title: string;
  subtitle: string;
  role: string;
  kinematics: string;
  tip: string;
  anchorZone:
    | 'column'
    | 'spindle_head'
    | 'tool_holder'
    | 'workpiece'
    | 'vise'
    | 'table_x'
    | 'saddle_y';
}

export type AutoCycleType =
  | 'surfacage'
  | 'rainure_x'
  | 'poche_rect'
  | 'percage_taraudage'
  | 'piece_complete';

export type AppSection = 'simulator' | 'anatomy' | 'tools' | 'cutting_theory';

export type GCodeDiagnosticLevel = 'error' | 'warning' | 'info';

export interface GCodeDiagnostic {
  lineNumber: number; // 1-based
  level: GCodeDiagnosticLevel;
  message: string;
}

export type GCodeMotionKind =
  | 'rapid'
  | 'linear'
  | 'arc_cw'
  | 'arc_ccw'
  | 'tool_change'
  | 'spindle'
  | 'coolant'
  | 'dwell'
  | 'stop'
  | 'end';

export interface GCodeStep {
  id: number;
  lineIndex: number; // 0-based
  rawLine: string;
  kind: GCodeMotionKind;
  from: ToolPos3D;
  to: ToolPos3D;
  points?: ToolPos3D[];
  feedMmMin: number;
  spindleRpm?: number;
  spindleOn?: boolean;
  coolantOn?: boolean;
  toolSwitch?: ActiveToolConfig;
  toolNumber?: number;
  toolLabel?: string;
  dwellSec?: number;
}

export interface GCodeToolpathSegment {
  lineIndex: number;
  kind: 'rapid' | 'feed';
  points: ToolPos3D[];
}

export interface IsoToolPreset {
  tNumber: number;
  label: string;
  config: ActiveToolConfig;
  isCustom?: boolean;
}

export interface GCodeToolUsage {
  tNumber: number;
  label: string;
  config: ActiveToolConfig;
}

export interface GCodeParseResult {
  steps: GCodeStep[];
  segments: GCodeToolpathSegment[];
  diagnostics: GCodeDiagnostic[];
  toolsUsed: GCodeToolUsage[];
  estimatedSeconds: number;
  rapidDistanceMm: number;
  feedDistanceMm: number;
  bounds: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    minZ: number;
    maxZ: number;
  };
  hasErrors: boolean;
}

export interface SavedCncProgram {
  id: string;
  name: string;
  description: string;
  gcode: string;
  stock: StockConfig;
  updatedAt: string;
  isBuiltIn?: boolean;
}

