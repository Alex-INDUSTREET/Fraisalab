import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  Copy,
  Droplets,
  Eye,
  FileCode2,
  Layers,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Wrench,
  X,
} from 'lucide-react';
import { CuttingParamsGuide } from './components/CuttingParamsGuide';
import { DiameterTenthControl } from './components/DiameterTenthControl';
import { GCodeProgramPanel, GCodeSimStatus } from './components/GCodeProgramPanel';
import { LatheAnatomyView } from './components/LatheAnatomyView';
import { MillingViewport3D, WorkpieceDirtyBounds } from './components/LatheViewport3D';
import { StandardToolsCatalog } from './components/StandardToolsCatalog';
import { ToolGeometryPreview } from './components/ToolGeometryPreview';
import { getNextAvailableSlot } from './components/ToolMagazinePanel';
import {
  MATERIALS,
  MILL_ANATOMY_PARTS,
  MILLING_TOOLS,
  TAP_SPECS,
  TOOL_LIST,
} from './data/latheData';
import {
  applyMillingStep,
  computeMachiningMetrics,
  detectMillingCollision,
  getAxisTravelBounds,
  getToolMaxDepthOfCutMm,
  GRID_NX,
  GRID_NY,
  MAX_STOCK_X_MM,
  MAX_STOCK_Y_MM,
  MAX_STOCK_Z_MM,
  MIN_STOCK_X_MM,
  MIN_STOCK_Y_MM,
  MIN_STOCK_Z_MM,
  spawnChipsFromCut,
  TRAVEL_X_MM,
  TRAVEL_Y_MM,
  TRAVEL_Z_MM,
} from './engine/cuttingEngine';
import {
  buildToolMagazineLabel,
  BUILTIN_GCODE_PROGRAMS,
  formatDiameterMm,
  formatProgramForExport,
  generateGCodeFromCycle,
  ISO_TOOL_MAGAZINE,
  parseGCodeProgram,
} from './engine/gcodeEngine';
import {
  ActiveToolConfig,
  AppSection,
  AutoCycleType,
  AxisZeroOffset,
  ChipParticle,
  CollisionInfo,
  CuttingParams,
  DrilledHoleRecord,
  IsoToolPreset,
  MaterialId,
  SavedCncProgram,
  StockConfig,
  ToolCategoryId,
  ToolPos3D,
} from './types/lathe';

const GRID_CELLS = GRID_NX * GRID_NY;
const SAVED_PROGRAMS_STORAGE_KEY = 'fraisalab_saved_cnc_programs_v1';
const TOOL_MAGAZINE_STORAGE_KEY = 'fraisalab_tool_magazine_v1';
const SHARED_APP_FALLBACK_URL =
  'https://ais-pre-uyqviejty56qmkfgudrahn-808020954368.europe-west2.run.app';
type ControlTab = 'stock' | 'tool' | 'cutting' | 'gcode';

interface AutoCycleWaypoint {
  x: number;
  y: number;
  z: number;
  speedMmSec: number;
  switchTool?: Partial<ActiveToolConfig>;
}

interface AutoCycleState {
  type: AutoCycleType;
  waypoints: AutoCycleWaypoint[];
  stepIndex: number;
}

function areCollisionsEqual(a: CollisionInfo | null, b: CollisionInfo | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.target === b.target &&
    a.message === b.message &&
    Math.abs(a.contactX - b.contactX) < 0.01 &&
    Math.abs(a.contactY - b.contactY) < 0.01 &&
    Math.abs(a.contactZ - b.contactZ) < 0.01
  );
}

export default function App() {
  const [section, setSection] = useState<AppSection>('simulator');
  const [controlTab, setControlTab] = useState<ControlTab>('stock');

  // 1. Prismatic Stock & Vise configuration
  const [stock, setStock] = useState<StockConfig>({
    materialId: 'steel_c45',
    lengthXMm: 120,
    widthYMm: 80,
    heightZMm: 32,
    viseClampingHeightMm: 10,
  });

  // 2. Active Spindle Tool (End mills, face mills, drills, taps)
  const [tool, setTool] = useState<ActiveToolConfig>({
    categoryId: 'fraise_cylindrique',
    diameterMm: 12,
    flutesCount: 4,
    tipAngleDeg: 90,
    threadPitchMm: 1.5,
    fluteLengthMm: 26,
    toolStickoutMm: 38,
    coating: 'carbide_tialn',
  });
  const toolRef = useRef<ActiveToolConfig>(tool);
  toolRef.current = tool;

  // 3. Cutting parameters
  const [params, setParams] = useState<CuttingParams>({
    spindleRpm: 3200,
    feedPerToothMm: 0.08,
    axialDepthApMm: 2.5,
    radialStepAePercent: 60,
    coolantOn: false,
  });

  // Machine runtime flags
  const [spindleRunning, setSpindleRunning] = useState<boolean>(true);
  const spindleRunningRef = useRef<boolean>(true);
  spindleRunningRef.current = spindleRunning;
  const [blockCollisions, setBlockCollisions] = useState<boolean>(true);
  const [showLoupe, setShowLoupe] = useState<boolean>(true);
  const [showAnatomyPins, setShowAnatomyPins] = useState<boolean>(false);
  const [selectedAnatomyId, setSelectedAnatomyId] = useState<string | null>(null);
  const [shareMenuOpen, setShareMenuOpen] = useState<boolean>(false);
  const [shareCopied, setShareCopied] = useState<boolean>(false);
  const shareCopyTimerRef = useRef<number | null>(null);
  const shareInputRef = useRef<HTMLInputElement | null>(null);

  // 3-Axis Tool Tip Coordinates: X (left-right), Y (front-back), Z (vertical, 0 = top of raw stock)
  const [toolPos, setToolPos] = useState<ToolPos3D>({
    x: 60,
    y: 40,
    z: 14,
  });
  const toolPosRef = useRef<ToolPos3D>(toolPos);
  toolPosRef.current = toolPos;

  // Independent X / Y / Z relative DRO zeroing
  const [axisZero, setAxisZero] = useState<AxisZeroOffset>({
    xMm: null,
    yMm: null,
    zMm: null,
  });

  const [keyboardSpeedMmSec, setKeyboardSpeedMmSec] = useState<10 | 1 | 0.1>(1);
  const keyboardSpeedRef = useRef<10 | 1 | 0.1>(1);
  keyboardSpeedRef.current = keyboardSpeedMmSec;

  const handleZeroAxis = useCallback((axis: 'x' | 'y' | 'z' | 'reset') => {
    if (axis === 'reset') {
      setAxisZero({ xMm: null, yMm: null, zMm: null });
      return;
    }
    if (axis === 'x') {
      setAxisZero((p) => ({ ...p, xMm: p.xMm === null ? toolPosRef.current.x : null }));
    } else if (axis === 'y') {
      setAxisZero((p) => ({ ...p, yMm: p.yMm === null ? toolPosRef.current.y : null }));
    } else {
      setAxisZero((p) => ({ ...p, zMm: p.zMm === null ? toolPosRef.current.z : null }));
    }
  }, []);

  // Workpiece 2.5D heightmap buffers (z = 0 top face down to -heightZMm)
  const heightMapRef = useRef<Float32Array>(new Float32Array(GRID_CELLS).fill(0));
  const machinedMaskRef = useRef<Uint8Array>(new Uint8Array(GRID_CELLS));
  const dirtyBoundsRef = useRef<WorkpieceDirtyBounds>({
    fullRebuild: true,
    ixMin: Infinity,
    ixMax: -Infinity,
    iyMin: Infinity,
    iyMax: -Infinity,
  });
  const drilledHolesRef = useRef<DrilledHoleRecord[]>([]);
  const chipsRef = useRef<ChipParticle[]>([]);
  const nextChipIdRef = useRef<number>(1);

  const [isCuttingNow, setIsCuttingNow] = useState(false);
  const [activeCutApMm, setActiveCutApMm] = useState(0);
  const [collisionWarning, setCollisionWarning] = useState<string | null>(null);
  const [activeCollision, setActiveCollision] = useState<CollisionInfo | null>(null);
  const [profileTick, setProfileTick] = useState(0);

  const [autoCycle, setAutoCycle] = useState<AutoCycleState | null>(null);
  const autoCycleRef = useRef<AutoCycleState | null>(null);
  autoCycleRef.current = autoCycle;

  // Custom & ISO Tool Magazine state (T01–T99)
  const [toolMagazine, setToolMagazine] = useState<Record<number, IsoToolPreset>>(() => {
    const base: Record<number, IsoToolPreset> = { ...ISO_TOOL_MAGAZINE };
    try {
      const raw = window.localStorage.getItem(TOOL_MAGAZINE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, IsoToolPreset>;
        if (parsed && typeof parsed === 'object') {
          for (const [k, val] of Object.entries(parsed)) {
            const tNum = Number(k);
            if (
              Number.isInteger(tNum) &&
              tNum >= 1 &&
              tNum <= 99 &&
              val &&
              val.config &&
              typeof val.config.diameterMm === 'number'
            ) {
              base[tNum] = {
                tNumber: tNum,
                label: val.label || buildToolMagazineLabel(tNum, val.config),
                config: {
                  ...val.config,
                  diameterMm: Math.round(val.config.diameterMm * 10) / 10,
                },
                isCustom: true,
              };
            }
          }
        }
      }
    } catch {
      // Ignore storage errors
    }
    return base;
  });
  const [quickMagSlot, setQuickMagSlot] = useState<number>(() =>
    getNextAvailableSlot(ISO_TOOL_MAGAZINE)
  );
  const [quickMagName, setQuickMagName] = useState<string>('');
  const [quickMagFeedback, setQuickMagFeedback] = useState<string | null>(null);
  const quickMagTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (quickMagTimerRef.current !== null) {
        window.clearTimeout(quickMagTimerRef.current);
      }
      if (shareCopyTimerRef.current !== null) {
        window.clearTimeout(shareCopyTimerRef.current);
      }
    };
  }, []);

  const shareAppUrl = useMemo(() => {
    if (
      typeof window !== 'undefined' &&
      window.location.hostname !== 'localhost' &&
      window.location.hostname !== '127.0.0.1' &&
      !window.location.hostname.includes('ais-dev-')
    ) {
      return window.location.origin;
    }
    return SHARED_APP_FALLBACK_URL;
  }, []);

  const handleCopyShareLink = useCallback(() => {
    const markCopied = () => {
      setShareCopied(true);
      if (shareCopyTimerRef.current !== null) {
        window.clearTimeout(shareCopyTimerRef.current);
      }
      shareCopyTimerRef.current = window.setTimeout(() => {
        setShareCopied(false);
        shareCopyTimerRef.current = null;
      }, 2400);
    };

    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard
        .writeText(shareAppUrl)
        .then(markCopied)
        .catch(() => {
          shareInputRef.current?.select();
        });
    } else {
      shareInputRef.current?.select();
    }
  }, [shareAppUrl]);

  // ISO G-code programming, simulation & saved library state
  const [savedPrograms, setSavedPrograms] = useState<SavedCncProgram[]>(() => {
    try {
      const raw = window.localStorage.getItem(SAVED_PROGRAMS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed as SavedCncProgram[];
      }
    } catch {
      // Ignore storage errors
    }
    return [];
  });
  const [activeProgramId, setActiveProgramId] = useState<string | null>(
    BUILTIN_GCODE_PROGRAMS[0].id
  );
  const [programName, setProgramName] = useState<string>(BUILTIN_GCODE_PROGRAMS[0].name);
  const [programDescription, setProgramDescription] = useState<string>(
    BUILTIN_GCODE_PROGRAMS[0].description
  );
  const [gcodeText, setGcodeText] = useState<string>(BUILTIN_GCODE_PROGRAMS[0].gcode);
  const [showToolpath3D, setShowToolpath3D] = useState<boolean>(true);
  const [resetStockOnStart, setResetStockOnStart] = useState<boolean>(true);
  const [gcodeSimStatus, setGcodeSimStatus] = useState<GCodeSimStatus>('idle');
  const gcodeSimStatusRef = useRef<GCodeSimStatus>('idle');
  gcodeSimStatusRef.current = gcodeSimStatus;
  const [gcodeStepIndex, setGcodeStepIndex] = useState<number>(0);
  const gcodeStepIndexRef = useRef<number>(0);
  gcodeStepIndexRef.current = gcodeStepIndex;
  const [gcodeSubPtIndex, setGcodeSubPtIndex] = useState<number>(0);
  const gcodeSubPtIndexRef = useRef<number>(0);
  gcodeSubPtIndexRef.current = gcodeSubPtIndex;
  const [gcodeSimSpeed, setGcodeSimSpeed] = useState<0.5 | 1 | 2 | 5>(1);
  const gcodeSimSpeedRef = useRef<0.5 | 1 | 2 | 5>(1);
  gcodeSimSpeedRef.current = gcodeSimSpeed;
  const gcodeDwellUntilRef = useRef<number | null>(null);

  const cutDecayTimerRef = useRef<number | null>(null);
  const prevStockDimsRef = useRef<{ l: number; w: number; h: number }>({
    l: stock.lengthXMm,
    w: stock.widthYMm,
    h: stock.heightZMm,
  });

  // Clamp heightmap cells if stock dimensions change after initial mount
  useEffect(() => {
    const prev = prevStockDimsRef.current;
    if (
      prev.l === stock.lengthXMm &&
      prev.w === stock.widthYMm &&
      prev.h === stock.heightZMm
    ) {
      return;
    }
    prevStockDimsRef.current = {
      l: stock.lengthXMm,
      w: stock.widthYMm,
      h: stock.heightZMm,
    };

    const hm = heightMapRef.current;
    for (let i = 0; i < hm.length; i++) {
      if (hm[i] < -stock.heightZMm) {
        hm[i] = -stock.heightZMm;
      }
    }
    dirtyBoundsRef.current.fullRebuild = true;
    setProfileTick((t) => t + 1);
  }, [stock.lengthXMm, stock.widthYMm, stock.heightZMm]);

  const resetWorkpiece = useCallback(() => {
    autoCycleRef.current = null;
    setAutoCycle(null);
    gcodeSimStatusRef.current = 'idle';
    gcodeStepIndexRef.current = 0;
    gcodeSubPtIndexRef.current = 0;
    setGcodeSimStatus('idle');
    setGcodeStepIndex(0);
    setGcodeSubPtIndex(0);
    heightMapRef.current.fill(0);
    machinedMaskRef.current.fill(0);
    dirtyBoundsRef.current = {
      fullRebuild: true,
      ixMin: Infinity,
      ixMax: -Infinity,
      iyMin: Infinity,
      iyMax: -Infinity,
    };
    drilledHolesRef.current = [];
    chipsRef.current = [];
    setCollisionWarning(null);
    setActiveCollision(null);
    setIsCuttingNow(false);
    setActiveCutApMm(0);
    const nextPos = {
      x: stock.lengthXMm / 2,
      y: stock.widthYMm / 2,
      z: 14,
    };
    toolPosRef.current = nextPos;
    setToolPos(nextPos);
    setProfileTick((t) => t + 1);
  }, [stock.lengthXMm, stock.widthYMm]);

  // Re-evaluate static collision when stock or tool configuration changes
  useEffect(() => {
    const col = detectMillingCollision(
      heightMapRef.current,
      stock,
      tool,
      toolPosRef.current.x,
      toolPosRef.current.y,
      toolPosRef.current.z,
      toolPosRef.current.x,
      toolPosRef.current.y,
      toolPosRef.current.z,
      drilledHolesRef.current
    );
    setActiveCollision((prev) => (areCollisionsEqual(prev, col) ? prev : col));
    if (col) {
      setCollisionWarning((prev) => (prev === col.message ? prev : col.message));
    }
  }, [stock, tool]);

  // Execute 3-axis tool motion & material removal within 400 x 350 x 300 mm axis travel
  const moveToolAndCut = useCallback(
    (rawNextX: number, rawNextY: number, rawNextZ: number, overrideTool?: ActiveToolConfig) => {
      const activeTool = overrideTool ?? tool;
      const bounds = getAxisTravelBounds(stock);

      let nextX = Math.max(bounds.minX, Math.min(bounds.maxX, rawNextX));
      let nextY = Math.max(bounds.minY, Math.min(bounds.maxY, rawNextY));
      let nextZ = Math.max(bounds.minZ, Math.min(bounds.maxZ, rawNextZ));

      const prev = toolPosRef.current;

      if (spindleRunning) {
        const res = applyMillingStep(
          heightMapRef.current,
          machinedMaskRef.current,
          drilledHolesRef.current,
          stock,
          activeTool,
          nextX,
          nextY,
          nextZ,
          prev.x,
          prev.y,
          prev.z,
          blockCollisions
        );

        nextX = res.finalX;
        nextY = res.finalY;
        nextZ = res.finalZ;
        setActiveCollision(res.activeCollision);
        setCollisionWarning(res.collisionWarning);

        if (res.wasBlocked) {
          if (autoCycleRef.current) {
            autoCycleRef.current = null;
            setAutoCycle(null);
          }
          if (gcodeSimStatusRef.current === 'running') {
            gcodeSimStatusRef.current = 'paused';
            setGcodeSimStatus('paused');
          }
        }

        if (res.dirtyIxMax >= res.dirtyIxMin && res.dirtyIyMax >= res.dirtyIyMin) {
          const db = dirtyBoundsRef.current;
          if (res.dirtyIxMin < db.ixMin) db.ixMin = res.dirtyIxMin;
          if (res.dirtyIxMax > db.ixMax) db.ixMax = res.dirtyIxMax;
          if (res.dirtyIyMin < db.iyMin) db.iyMin = res.dirtyIyMin;
          if (res.dirtyIyMax > db.iyMax) db.iyMax = res.dirtyIyMax;
        }

        if (res.removedVolumeMm3 > 0.02) {
          setIsCuttingNow(true);
          setActiveCutApMm((prevAp) => Math.max(res.maxDepthCutMm, prevAp * 0.65));

          const spawnX = res.cutContactX ?? nextX;
          const spawnY = res.cutContactY ?? nextY;
          const spawnZ = res.cutContactZ ?? nextZ;
          const spawned = spawnChipsFromCut(
            nextChipIdRef,
            spawnX,
            spawnY,
            spawnZ,
            res.removedVolumeMm3,
            stock,
            activeTool,
            params
          );
          chipsRef.current.push(...spawned);

          if (cutDecayTimerRef.current) {
            window.clearTimeout(cutDecayTimerRef.current);
          }
          cutDecayTimerRef.current = window.setTimeout(() => {
            setIsCuttingNow(false);
            setActiveCutApMm(0);
          }, 180);

          setProfileTick((t) => t + 1);
        }
      } else {
        const col = detectMillingCollision(
          heightMapRef.current,
          stock,
          activeTool,
          nextX,
          nextY,
          nextZ,
          prev.x,
          prev.y,
          prev.z,
          drilledHolesRef.current
        );
        if (col) {
          setActiveCollision(col);
          setCollisionWarning(col.message);
          if (blockCollisions) {
            if (gcodeSimStatusRef.current === 'running') {
              gcodeSimStatusRef.current = 'paused';
              setGcodeSimStatus('paused');
            }
            return;
          }
        } else if (
          nextX >= 0 &&
          nextX <= stock.lengthXMm &&
          nextY >= 0 &&
          nextY <= stock.widthYMm &&
          nextZ < -0.15
        ) {
          setActiveCollision({
            target: 'spindle_holder',
            contactX: nextX,
            contactY: nextY,
            contactZ: nextZ,
            message: 'Broche à l’arrêt : dégagez l’outil ou démarrez la rotation.',
          });
          setCollisionWarning('Broche à l’arrêt : mettez la broche en rotation pour fraiser.');
          if (blockCollisions) {
            if (gcodeSimStatusRef.current === 'running') {
              gcodeSimStatusRef.current = 'paused';
              setGcodeSimStatus('paused');
            }
            return;
          }
        } else {
          setActiveCollision(null);
          setCollisionWarning(null);
        }
      }

      toolPosRef.current = { x: nextX, y: nextY, z: nextZ };
      setToolPos({ x: nextX, y: nextY, z: nextZ });
    },
    [blockCollisions, params, spindleRunning, stock, tool]
  );

  const moveToolAndCutRef = useRef(moveToolAndCut);
  moveToolAndCutRef.current = moveToolAndCut;

  // Continuous 3-axis keyboard jogging: Arrows (X/Y), R/F or PageUp/PageDown (Z)
  useEffect(() => {
    if (section !== 'simulator') return;

    const pressed = new Set<string>();
    let rafId = 0;
    let lastTime = 0;

    const stepMotion = (dtSec: number) => {
      if (autoCycleRef.current) return;
      const dxDir = (pressed.has('ArrowRight') ? 1 : 0) - (pressed.has('ArrowLeft') ? 1 : 0);
      const dyDir = (pressed.has('ArrowUp') ? 1 : 0) - (pressed.has('ArrowDown') ? 1 : 0);
      const dzDir =
        (pressed.has('PageUp') || pressed.has('r') || pressed.has('R') ? 1 : 0) -
        (pressed.has('PageDown') || pressed.has('f') || pressed.has('F') ? 1 : 0);

      if (dxDir === 0 && dyDir === 0 && dzDir === 0) return;

      const delta = keyboardSpeedRef.current * dtSec;
      const cur = toolPosRef.current;
      moveToolAndCutRef.current(
        cur.x + dxDir * delta,
        cur.y + dyDir * delta,
        cur.z + dzDir * delta
      );
    };

    const tick = (now: number) => {
      if (pressed.size === 0) {
        rafId = 0;
        return;
      }
      const dt = Math.min(0.05, Math.max(0.004, (now - lastTime) / 1000));
      lastTime = now;
      stepMotion(dt);
      rafId = requestAnimationFrame(tick);
    };

    const isControlKey = (key: string) =>
      key === 'ArrowLeft' ||
      key === 'ArrowRight' ||
      key === 'ArrowUp' ||
      key === 'ArrowDown' ||
      key === 'PageUp' ||
      key === 'PageDown' ||
      key === 'r' ||
      key === 'R' ||
      key === 'f' ||
      key === 'F';

    const onKeyDown = (e: KeyboardEvent) => {
      if (!isControlKey(e.key)) return;
      const active = document.activeElement;
      if (
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement ||
        active instanceof HTMLSelectElement
      ) {
        return;
      }
      e.preventDefault();
      if (autoCycleRef.current) return;

      const wasEmpty = pressed.size === 0;
      if (!pressed.has(e.key)) {
        pressed.add(e.key);
        if (!e.repeat) {
          stepMotion(1 / 60);
        }
      }
      if (wasEmpty && !rafId) {
        lastTime = performance.now();
        rafId = requestAnimationFrame(tick);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (!isControlKey(e.key)) return;
      pressed.delete(e.key);
      if (pressed.size === 0 && rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const onBlur = () => {
      pressed.clear();
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [section]);

  const isAutoCycleActive = Boolean(autoCycle);

  // Automatic 3-Axis Cycle Runner
  useEffect(() => {
    if (!isAutoCycleActive) return;

    if (!spindleRunningRef.current) {
      spindleRunningRef.current = true;
      setSpindleRunning(true);
    }

    let rafId = 0;
    let lastTime = performance.now();
    let lastSwitchedStepIdx = -1;

    const stepCycle = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.002, (now - lastTime) / 1000));
      lastTime = now;

      const currentCycle = autoCycleRef.current;
      if (!currentCycle) return;

      const wp = currentCycle.waypoints[currentCycle.stepIndex];
      if (!wp) {
        autoCycleRef.current = null;
        setAutoCycle(null);
        return;
      }

      let activeOverride: ActiveToolConfig | undefined;
      if (wp.switchTool) {
        const currentTool = toolRef.current;
        const nextCat = wp.switchTool.categoryId ?? currentTool.categoryId;
        const nextSpec = MILLING_TOOLS[nextCat];
        activeOverride = {
          ...currentTool,
          fluteLengthMm: nextSpec.usefulCutLengthMm,
          toolStickoutMm: nextSpec.defaultStickoutMm,
          ...wp.switchTool,
        };
        if (lastSwitchedStepIdx !== currentCycle.stepIndex) {
          lastSwitchedStepIdx = currentCycle.stepIndex;
          toolRef.current = activeOverride;
          setTool(activeOverride);
        }
      }

      const cur = toolPosRef.current;
      const dx = wp.x - cur.x;
      const dy = wp.y - cur.y;
      const dz = wp.z - cur.z;
      const dist = Math.hypot(dx, dy, dz);
      const stepDist = wp.speedMmSec * dt;

      if (dist <= stepDist || dist < 0.12) {
        moveToolAndCutRef.current(wp.x, wp.y, wp.z, activeOverride);
        if (!autoCycleRef.current) return;
        const nextIdx = currentCycle.stepIndex + 1;
        if (nextIdx >= currentCycle.waypoints.length) {
          autoCycleRef.current = null;
          setAutoCycle(null);
          return;
        }
        const nextCycle = { ...currentCycle, stepIndex: nextIdx };
        autoCycleRef.current = nextCycle;
        setAutoCycle(nextCycle);
      } else {
        const ratio = stepDist / dist;
        moveToolAndCutRef.current(
          cur.x + dx * ratio,
          cur.y + dy * ratio,
          cur.z + dz * ratio,
          activeOverride
        );
        if (!autoCycleRef.current) return;
      }

      rafId = requestAnimationFrame(stepCycle);
    };

    rafId = requestAnimationFrame(stepCycle);
    return () => cancelAnimationFrame(rafId);
  }, [isAutoCycleActive]);

  // Parse ISO G-code program reactively while idle; keep a stable run snapshot during playback
  const liveGCodeParseResult = useMemo(
    () =>
      parseGCodeProgram(
        gcodeText,
        tool,
        stock,
        params,
        { x: 0, y: 0, z: 20 },
        toolMagazine
      ),
    [gcodeText, tool, stock, params, toolMagazine]
  );
  const frozenGCodeRunRef = useRef<ReturnType<typeof parseGCodeProgram> | null>(null);
  if (gcodeSimStatus === 'idle') {
    frozenGCodeRunRef.current = null;
  } else if (!frozenGCodeRunRef.current) {
    frozenGCodeRunRef.current = liveGCodeParseResult;
  }
  const gcodeParseResult = frozenGCodeRunRef.current ?? liveGCodeParseResult;
  const gcodeParseRef = useRef(gcodeParseResult);
  gcodeParseRef.current = gcodeParseResult;

  // ISO G-code Simulation Runner (60fps smooth interpolation + M/T/S execution)
  useEffect(() => {
    if (gcodeSimStatus !== 'running') {
      gcodeDwellUntilRef.current = null;
      return;
    }

    let rafId = 0;
    let lastTime = performance.now();

    const tickGCode = (now: number) => {
      if (gcodeSimStatusRef.current !== 'running') return;
      const dt = Math.min(0.05, Math.max(0.002, (now - lastTime) / 1000));
      lastTime = now;

      const parsed = gcodeParseRef.current;
      const idx = gcodeStepIndexRef.current;
      const step = parsed.steps[idx];

      if (!step) {
        gcodeSimStatusRef.current = 'idle';
        gcodeStepIndexRef.current = 0;
        gcodeSubPtIndexRef.current = 0;
        setGcodeSimStatus('idle');
        setGcodeStepIndex(0);
        setGcodeSubPtIndex(0);
        return;
      }

      if (step.kind === 'tool_change') {
        if (step.toolSwitch) {
          toolRef.current = step.toolSwitch;
          setTool(step.toolSwitch);
        }
        gcodeStepIndexRef.current = idx + 1;
        gcodeSubPtIndexRef.current = 0;
        setGcodeStepIndex(idx + 1);
        setGcodeSubPtIndex(0);
        rafId = requestAnimationFrame(tickGCode);
        return;
      }

      if (step.kind === 'spindle') {
        const nextOn = Boolean(step.spindleOn);
        if (spindleRunningRef.current !== nextOn) {
          spindleRunningRef.current = nextOn;
          setSpindleRunning(nextOn);
        }
        if (step.spindleRpm !== undefined) {
          const nextRpm = step.spindleRpm;
          setParams((p) => (p.spindleRpm === nextRpm ? p : { ...p, spindleRpm: nextRpm }));
        }
        gcodeStepIndexRef.current = idx + 1;
        gcodeSubPtIndexRef.current = 0;
        setGcodeStepIndex(idx + 1);
        setGcodeSubPtIndex(0);
        rafId = requestAnimationFrame(tickGCode);
        return;
      }

      if (step.kind === 'coolant') {
        const nextCool = Boolean(step.coolantOn);
        setParams((p) => (p.coolantOn === nextCool ? p : { ...p, coolantOn: nextCool }));
        gcodeStepIndexRef.current = idx + 1;
        gcodeSubPtIndexRef.current = 0;
        setGcodeStepIndex(idx + 1);
        setGcodeSubPtIndex(0);
        rafId = requestAnimationFrame(tickGCode);
        return;
      }

      if (step.kind === 'stop') {
        gcodeStepIndexRef.current = idx + 1;
        gcodeSubPtIndexRef.current = 0;
        gcodeSimStatusRef.current = 'paused';
        setGcodeStepIndex(idx + 1);
        setGcodeSubPtIndex(0);
        setGcodeSimStatus('paused');
        return;
      }

      if (step.kind === 'end') {
        spindleRunningRef.current = false;
        setSpindleRunning(false);
        setParams((p) => (p.coolantOn ? { ...p, coolantOn: false } : p));
        gcodeSimStatusRef.current = 'idle';
        gcodeStepIndexRef.current = 0;
        gcodeSubPtIndexRef.current = 0;
        setGcodeSimStatus('idle');
        setGcodeStepIndex(0);
        setGcodeSubPtIndex(0);
        return;
      }

      if (step.kind === 'dwell') {
        if (gcodeDwellUntilRef.current === null) {
          const waitMs = ((step.dwellSec ?? 0.5) / gcodeSimSpeedRef.current) * 1000;
          gcodeDwellUntilRef.current = now + waitMs;
        }
        if (now >= gcodeDwellUntilRef.current) {
          gcodeDwellUntilRef.current = null;
          gcodeStepIndexRef.current = idx + 1;
          gcodeSubPtIndexRef.current = 0;
          setGcodeStepIndex(idx + 1);
          setGcodeSubPtIndex(0);
        }
        rafId = requestAnimationFrame(tickGCode);
        return;
      }

      // Motion step: rapid, linear, arc_cw, arc_ccw
      const pts = step.points && step.points.length > 0 ? step.points : [step.to];
      const subIdx = Math.min(pts.length - 1, gcodeSubPtIndexRef.current);
      const wp = pts[subIdx];

      const simMult = gcodeSimSpeedRef.current;
      const baseSpeed =
        step.kind === 'rapid'
          ? 115
          : Math.max(16, Math.min(180, (step.feedMmMin / 60) * 3.5));
      const stepDist = baseSpeed * simMult * dt;

      const cur = toolPosRef.current;
      const dx = wp.x - cur.x;
      const dy = wp.y - cur.y;
      const dz = wp.z - cur.z;
      const dist = Math.hypot(dx, dy, dz);

      if (dist <= stepDist || dist < 0.08) {
        moveToolAndCutRef.current(wp.x, wp.y, wp.z);
        if (gcodeSimStatusRef.current !== 'running') return;
        if (subIdx + 1 < pts.length) {
          gcodeSubPtIndexRef.current = subIdx + 1;
          setGcodeSubPtIndex(subIdx + 1);
        } else {
          gcodeSubPtIndexRef.current = 0;
          setGcodeSubPtIndex(0);
          if (idx + 1 >= parsed.steps.length) {
            gcodeSimStatusRef.current = 'idle';
            gcodeStepIndexRef.current = 0;
            setGcodeSimStatus('idle');
            setGcodeStepIndex(0);
            return;
          } else {
            gcodeStepIndexRef.current = idx + 1;
            setGcodeStepIndex(idx + 1);
          }
        }
      } else {
        const ratio = stepDist / dist;
        moveToolAndCutRef.current(
          cur.x + dx * ratio,
          cur.y + dy * ratio,
          cur.z + dz * ratio
        );
        if (gcodeSimStatusRef.current !== 'running') return;
      }

      rafId = requestAnimationFrame(tickGCode);
    };

    rafId = requestAnimationFrame(tickGCode);
    return () => cancelAnimationFrame(rafId);
  }, [gcodeSimStatus]);

  const prepareFreshStockForGCode = useCallback(() => {
    heightMapRef.current.fill(0);
    machinedMaskRef.current.fill(0);
    dirtyBoundsRef.current = {
      fullRebuild: true,
      ixMin: Infinity,
      ixMax: -Infinity,
      iyMin: Infinity,
      iyMax: -Infinity,
    };
    drilledHolesRef.current = [];
    chipsRef.current = [];
    setCollisionWarning(null);
    setActiveCollision(null);
    setIsCuttingNow(false);
    setActiveCutApMm(0);
    const startPos = { x: 0, y: 0, z: 20 };
    toolPosRef.current = startPos;
    setToolPos(startPos);
    setProfileTick((t) => t + 1);
  }, []);

  const handleStartGCodeSim = useCallback(() => {
    if (gcodeParseResult.steps.length === 0 || gcodeParseResult.hasErrors) return;
    autoCycleRef.current = null;
    setAutoCycle(null);
    if (gcodeSimStatus === 'idle') {
      frozenGCodeRunRef.current = liveGCodeParseResult;
      if (resetStockOnStart) {
        prepareFreshStockForGCode();
      }
      gcodeStepIndexRef.current = 0;
      gcodeSubPtIndexRef.current = 0;
      setGcodeStepIndex(0);
      setGcodeSubPtIndex(0);
    }
    gcodeSimStatusRef.current = 'running';
    setGcodeSimStatus('running');
  }, [
    gcodeParseResult.hasErrors,
    gcodeParseResult.steps.length,
    gcodeSimStatus,
    liveGCodeParseResult,
    prepareFreshStockForGCode,
    resetStockOnStart,
  ]);

  const handlePauseGCodeSim = useCallback(() => {
    gcodeSimStatusRef.current = 'paused';
    setGcodeSimStatus('paused');
  }, []);

  const handleStopGCodeSim = useCallback(() => {
    gcodeSimStatusRef.current = 'idle';
    gcodeStepIndexRef.current = 0;
    gcodeSubPtIndexRef.current = 0;
    setGcodeSimStatus('idle');
    setGcodeStepIndex(0);
    setGcodeSubPtIndex(0);
  }, []);

  const handleStepGCodeSim = useCallback(() => {
    const activeRun =
      gcodeSimStatus === 'idle' ? liveGCodeParseResult : gcodeParseResult;
    const steps = activeRun.steps;
    if (steps.length === 0 || activeRun.hasErrors) return;
    autoCycleRef.current = null;
    setAutoCycle(null);

    let idx = gcodeStepIndex;
    if (gcodeSimStatus === 'idle') {
      frozenGCodeRunRef.current = activeRun;
      if (resetStockOnStart) {
        prepareFreshStockForGCode();
      }
      idx = 0;
      gcodeSubPtIndexRef.current = 0;
      setGcodeSubPtIndex(0);
    }

    const step = steps[idx];
    if (!step) {
      gcodeSimStatusRef.current = 'idle';
      gcodeStepIndexRef.current = 0;
      setGcodeSimStatus('idle');
      setGcodeStepIndex(0);
      return;
    }

    if (step.kind === 'tool_change' && step.toolSwitch) {
      toolRef.current = step.toolSwitch;
      setTool(step.toolSwitch);
    } else if (step.kind === 'spindle') {
      const nextOn = Boolean(step.spindleOn);
      spindleRunningRef.current = nextOn;
      setSpindleRunning(nextOn);
      if (step.spindleRpm !== undefined) {
        const nextRpm = step.spindleRpm;
        setParams((p) => (p.spindleRpm === nextRpm ? p : { ...p, spindleRpm: nextRpm }));
      }
    } else if (step.kind === 'coolant') {
      const nextCool = Boolean(step.coolantOn);
      setParams((p) => (p.coolantOn === nextCool ? p : { ...p, coolantOn: nextCool }));
    } else if (step.kind === 'end') {
      spindleRunningRef.current = false;
      setSpindleRunning(false);
      setParams((p) => (p.coolantOn ? { ...p, coolantOn: false } : p));
      gcodeSimStatusRef.current = 'idle';
      gcodeStepIndexRef.current = 0;
      gcodeSubPtIndexRef.current = 0;
      setGcodeSimStatus('idle');
      setGcodeStepIndex(0);
      setGcodeSubPtIndex(0);
      return;
    } else if (
      step.kind === 'rapid' ||
      step.kind === 'linear' ||
      step.kind === 'arc_cw' ||
      step.kind === 'arc_ccw'
    ) {
      const pts = step.points && step.points.length > 0 ? step.points : [step.to];
      for (const pt of pts) {
        moveToolAndCut(pt.x, pt.y, pt.z);
      }
    }

    const nextIdx = idx + 1;
    gcodeSubPtIndexRef.current = 0;
    setGcodeSubPtIndex(0);
    if (nextIdx >= steps.length) {
      gcodeSimStatusRef.current = 'idle';
      gcodeStepIndexRef.current = 0;
      setGcodeSimStatus('idle');
      setGcodeStepIndex(0);
    } else {
      gcodeStepIndexRef.current = nextIdx;
      gcodeSimStatusRef.current = 'paused';
      setGcodeStepIndex(nextIdx);
      setGcodeSimStatus('paused');
    }
  }, [
    gcodeParseResult,
    gcodeSimStatus,
    gcodeStepIndex,
    liveGCodeParseResult,
    moveToolAndCut,
    prepareFreshStockForGCode,
    resetStockOnStart,
  ]);

  const persistToolMagazine = useCallback((nextMap: Record<number, IsoToolPreset>) => {
    setToolMagazine(nextMap);
    try {
      const customOnly: Record<string, IsoToolPreset> = {};
      for (const [k, v] of Object.entries(nextMap)) {
        if (v.isCustom || !ISO_TOOL_MAGAZINE[v.tNumber]) {
          customOnly[k] = v;
        }
      }
      window.localStorage.setItem(TOOL_MAGAZINE_STORAGE_KEY, JSON.stringify(customOnly));
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleSaveMagazineTool = useCallback(
    (tNumber: number, config: ActiveToolConfig, customName?: string) => {
      const cleanSlot = Math.max(1, Math.min(99, Math.round(tNumber) || 13));
      const cleanConfig: ActiveToolConfig = {
        ...config,
        diameterMm: Math.round(config.diameterMm * 10) / 10,
        toolStickoutMm: Math.max(config.toolStickoutMm, config.fluteLengthMm + 4),
      };
      const label = buildToolMagazineLabel(cleanSlot, cleanConfig, customName);
      const nextMap: Record<number, IsoToolPreset> = {
        ...toolMagazine,
        [cleanSlot]: {
          tNumber: cleanSlot,
          label,
          config: cleanConfig,
          isCustom: true,
        },
      };
      persistToolMagazine(nextMap);
      setQuickMagSlot(getNextAvailableSlot(nextMap));
    },
    [persistToolMagazine, toolMagazine]
  );

  const handleDeleteMagazineTool = useCallback(
    (tNumber: number) => {
      const nextMap: Record<number, IsoToolPreset> = { ...toolMagazine };
      if (ISO_TOOL_MAGAZINE[tNumber]) {
        nextMap[tNumber] = ISO_TOOL_MAGAZINE[tNumber];
      } else {
        delete nextMap[tNumber];
      }
      persistToolMagazine(nextMap);
      setQuickMagSlot(getNextAvailableSlot(nextMap));
    },
    [persistToolMagazine, toolMagazine]
  );

  const handleResetMagazineDefaults = useCallback(() => {
    const base = { ...ISO_TOOL_MAGAZINE };
    setToolMagazine(base);
    setQuickMagSlot(getNextAvailableSlot(base));
    try {
      window.localStorage.removeItem(TOOL_MAGAZINE_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const persistSavedPrograms = useCallback((nextList: SavedCncProgram[]) => {
    setSavedPrograms(nextList);
    try {
      window.localStorage.setItem(SAVED_PROGRAMS_STORAGE_KEY, JSON.stringify(nextList));
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleSaveProgram = useCallback(
    (asNew = false) => {
      const cleanName = programName.trim() || 'Programme CNC sans titre';
      const nowIso = new Date().toISOString();
      const existingIdx = !asNew
        ? savedPrograms.findIndex((p) => p.id === activeProgramId && !p.isBuiltIn)
        : -1;

      if (existingIdx >= 0) {
        const updated = [...savedPrograms];
        updated[existingIdx] = {
          ...updated[existingIdx],
          name: cleanName,
          description: programDescription.trim(),
          gcode: gcodeText,
          stock: { ...stock },
          updatedAt: nowIso,
        };
        persistSavedPrograms(updated);
      } else {
        const newId = `prog_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const newProg: SavedCncProgram = {
          id: newId,
          name: asNew ? `${cleanName} (copie)` : cleanName,
          description: programDescription.trim(),
          gcode: gcodeText,
          stock: { ...stock },
          updatedAt: nowIso,
        };
        persistSavedPrograms([newProg, ...savedPrograms]);
        setActiveProgramId(newId);
        if (asNew) setProgramName(newProg.name);
      }
    },
    [
      activeProgramId,
      gcodeText,
      persistSavedPrograms,
      programDescription,
      programName,
      savedPrograms,
      stock,
    ]
  );

  const handleLoadProgram = useCallback(
    (prog: SavedCncProgram) => {
      setGcodeSimStatus('idle');
      setGcodeStepIndex(0);
      setGcodeSubPtIndex(0);
      setActiveProgramId(prog.id);
      setProgramName(prog.name);
      setProgramDescription(prog.description);
      setGcodeText(prog.gcode);
      setStock({
        ...prog.stock,
        lengthXMm: Math.max(MIN_STOCK_X_MM, Math.min(MAX_STOCK_X_MM, prog.stock.lengthXMm)),
        widthYMm: Math.max(MIN_STOCK_Y_MM, Math.min(MAX_STOCK_Y_MM, prog.stock.widthYMm)),
        heightZMm: Math.max(MIN_STOCK_Z_MM, Math.min(MAX_STOCK_Z_MM, prog.stock.heightZMm)),
      });
      prepareFreshStockForGCode();
    },
    [prepareFreshStockForGCode]
  );

  const handleDeleteProgram = useCallback(
    (id: string) => {
      const next = savedPrograms.filter((p) => p.id !== id);
      persistSavedPrograms(next);
      if (activeProgramId === id) {
        setActiveProgramId(null);
      }
    },
    [activeProgramId, persistSavedPrograms, savedPrograms]
  );

  const handleNewProgram = useCallback(() => {
    setGcodeSimStatus('idle');
    setGcodeStepIndex(0);
    setGcodeSubPtIndex(0);
    setActiveProgramId(null);
    setProgramName('Nouveau programme CNC');
    setProgramDescription('');
    setGcodeText(
      [
        '%',
        'O0010 (NOUVEAU PROGRAMME ISO)',
        'G21 G90 G17 G54',
        'T02 M06 (FRAISE CYLINDRIQUE D12)',
        'S3000 M03',
        'G00 X20.0 Y20.0 Z15.0',
        'G01 Z-2.0 F200',
        'G01 X100.0 F500',
        'G00 Z20.0',
        'M05',
        'M30',
        '%',
      ].join('\n')
    );
  }, []);

  const handleExportNcFile = useCallback(() => {
    const content = formatProgramForExport(programName || 'programme_cnc', gcodeText, stock);
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const safeFileName = (programName || 'programme_cnc')
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '');
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeFileName || 'programme_cnc'}.nc`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [gcodeText, programName, stock]);

  const handleGenerateFromCycle = useCallback(
    (cycle: AutoCycleType) => {
      const generated = generateGCodeFromCycle(cycle, stock, tool, params);
      setGcodeSimStatus('idle');
      setGcodeStepIndex(0);
      setGcodeSubPtIndex(0);
      setActiveProgramId(null);
      setProgramName(generated.name);
      setProgramDescription(generated.description);
      setGcodeText(generated.gcode);
      setControlTab('gcode');
    },
    [params, stock, tool]
  );

  const activeGCodeLine =
    gcodeSimStatus !== 'idle'
      ? (gcodeParseResult.steps[gcodeStepIndex]?.lineIndex ?? null)
      : null;
  const isMachineBusy = Boolean(autoCycle) || gcodeSimStatus === 'running';

  // Trigger automated 3-axis milling cycles
  const startAutoCycle = (type: AutoCycleType) => {
    if (!spindleRunningRef.current) {
      spindleRunningRef.current = true;
      setSpindleRunning(true);
    }
    const L = stock.lengthXMm;
    const W = stock.widthYMm;
    const toolMaxAp = getToolMaxDepthOfCutMm(tool, stock.materialId);
    const ap = Math.min(params.axialDepthApMm, toolMaxAp);
    const feedSpeed = Math.max(22, Math.min(72, (params.spindleRpm * tool.flutesCount * params.feedPerToothMm) / 18));

    if (type === 'surfacage') {
      const d = 40;
      const zCut = -Math.min(2.0, ap);
      const stepY = d * 0.65;
      const wps: AutoCycleWaypoint[] = [
        {
          x: -24,
          y: 16,
          z: 12,
          speedMmSec: 120,
          switchTool: { categoryId: 'fraise_surfacer', diameterMm: d, flutesCount: 5, tipAngleDeg: 45 },
        },
        { x: -24, y: 16, z: zCut, speedMmSec: 80 },
      ];
      let dirRight = true;
      for (let y = 16; y <= W - 12 + stepY * 0.5; y += stepY) {
        const yc = Math.min(W - 12, y);
        wps.push({ x: dirRight ? L + 24 : -24, y: yc, z: zCut, speedMmSec: feedSpeed * 1.15 });
        if (yc < W - 12) {
          const nextY = Math.min(W - 12, yc + stepY);
          wps.push({ x: dirRight ? L + 24 : -24, y: nextY, z: zCut, speedMmSec: 80 });
        }
        dirRight = !dirRight;
      }
      wps.push({ x: L / 2, y: W / 2, z: 16, speedMmSec: 120 });
      setAutoCycle({ type, stepIndex: 0, waypoints: wps });
    } else if (type === 'rainure_x') {
      const zCut = -Math.min(4.0, ap * 1.3);
      const yMid = W / 2;
      setAutoCycle({
        type,
        stepIndex: 0,
        waypoints: [
          {
            x: 18,
            y: yMid,
            z: 10,
            speedMmSec: 110,
            switchTool: { categoryId: 'fraise_cylindrique', diameterMm: 10, flutesCount: 4, tipAngleDeg: 90 },
          },
          { x: 18, y: yMid, z: 1.5, speedMmSec: 80 },
          { x: 18, y: yMid, z: zCut, speedMmSec: feedSpeed * 0.45 },
          { x: L - 18, y: yMid, z: zCut, speedMmSec: feedSpeed },
          { x: L - 18, y: yMid, z: 14, speedMmSec: 100 },
        ],
      });
    } else if (type === 'poche_rect') {
      const d = 12;
      const zCut = -Math.min(5.0, Math.max(2.5, ap * 1.4));
      const x1 = Math.max(22, L * 0.25);
      const x2 = Math.min(L - 22, L * 0.75);
      const y1 = Math.max(16, W * 0.25);
      const y2 = Math.min(W - 16, W * 0.75);
      const cx = L / 2;
      const cy = W / 2;
      const wps: AutoCycleWaypoint[] = [
        {
          x: cx,
          y: cy,
          z: 12,
          speedMmSec: 110,
          switchTool: { categoryId: 'fraise_cylindrique', diameterMm: d, flutesCount: 4, tipAngleDeg: 90 },
        },
        { x: cx, y: cy, z: zCut, speedMmSec: feedSpeed * 0.4 },
        // Inner loop
        { x: cx - 10, y: cy, z: zCut, speedMmSec: feedSpeed },
        { x: cx - 10, y: cy + 8, z: zCut, speedMmSec: feedSpeed },
        { x: cx + 10, y: cy + 8, z: zCut, speedMmSec: feedSpeed },
        { x: cx + 10, y: cy - 8, z: zCut, speedMmSec: feedSpeed },
        { x: cx - 10, y: cy - 8, z: zCut, speedMmSec: feedSpeed },
        // Outer perimeter
        { x: x1, y: y1, z: zCut, speedMmSec: feedSpeed },
        { x: x2, y: y1, z: zCut, speedMmSec: feedSpeed },
        { x: x2, y: y2, z: zCut, speedMmSec: feedSpeed },
        { x: x1, y: y2, z: zCut, speedMmSec: feedSpeed },
        { x: x1, y: y1, z: zCut, speedMmSec: feedSpeed },
        { x: x1, y: y1, z: 16, speedMmSec: 110 },
      ];
      setAutoCycle({ type, stepIndex: 0, waypoints: wps });
    } else if (type === 'percage_taraudage') {
      const hole1 = { x: Math.max(18, L * 0.2), y: Math.max(15, W * 0.22) };
      const hole2 = { x: Math.min(L - 18, L * 0.8), y: Math.min(W - 15, W * 0.78) };
      const drillDepth = -Math.min(stock.heightZMm - 4, 20);
      const tapDepth = drillDepth + 4;
      const drillMaxPeck = getToolMaxDepthOfCutMm(
        {
          ...tool,
          categoryId: 'foret_helicoidal',
          diameterMm: 8.5,
          flutesCount: 2,
          tipAngleDeg: 118,
          fluteLengthMm: MILLING_TOOLS.foret_helicoidal.usefulCutLengthMm,
        },
        stock.materialId
      );
      const peckStep = Math.max(4, Math.min(8, drillMaxPeck * 0.85));
      const buildPeckSteps = (hx: number, hy: number): AutoCycleWaypoint[] => {
        const steps: AutoCycleWaypoint[] = [];
        for (let z = -peckStep; z > drillDepth; z -= peckStep) {
          steps.push({ x: hx, y: hy, z, speedMmSec: 28 });
          steps.push({ x: hx, y: hy, z: 2, speedMmSec: 80 });
        }
        steps.push({ x: hx, y: hy, z: drillDepth, speedMmSec: 26 });
        steps.push({ x: hx, y: hy, z: 14, speedMmSec: 100 });
        return steps;
      };
      setAutoCycle({
        type,
        stepIndex: 0,
        waypoints: [
          {
            x: hole1.x,
            y: hole1.y,
            z: 14,
            speedMmSec: 110,
            switchTool: { categoryId: 'foret_helicoidal', diameterMm: 8.5, flutesCount: 2, tipAngleDeg: 118 },
          },
          ...buildPeckSteps(hole1.x, hole1.y),
          { x: hole2.x, y: hole2.y, z: 14, speedMmSec: 110 },
          ...buildPeckSteps(hole2.x, hole2.y),
          { x: hole2.x, y: hole2.y, z: 18, speedMmSec: 110 },
          // Switch to M10 tap
          {
            x: hole1.x,
            y: hole1.y,
            z: 18,
            speedMmSec: 110,
            switchTool: { categoryId: 'taraud_machine', diameterMm: 10, flutesCount: 3, tipAngleDeg: 60, threadPitchMm: 1.5 },
          },
          { x: hole1.x, y: hole1.y, z: tapDepth, speedMmSec: 22 },
          { x: hole1.x, y: hole1.y, z: 16, speedMmSec: 36 },
          { x: hole2.x, y: hole2.y, z: 16, speedMmSec: 100 },
          { x: hole2.x, y: hole2.y, z: tapDepth, speedMmSec: 22 },
          { x: hole2.x, y: hole2.y, z: 18, speedMmSec: 80 },
        ],
      });
    } else if (type === 'piece_complete') {
      const cx = L / 2;
      const cy = W / 2;
      const holeA = { x: Math.max(16, L * 0.16), y: cy };
      const holeB = { x: Math.min(L - 16, L * 0.84), y: cy };
      const pocketMaxAp = getToolMaxDepthOfCutMm(
        {
          ...tool,
          categoryId: 'fraise_cylindrique',
          diameterMm: 12,
          flutesCount: 4,
          tipAngleDeg: 90,
          fluteLengthMm: MILLING_TOOLS.fraise_cylindrique.usefulCutLengthMm,
        },
        stock.materialId
      );
      const pocketTargetZ = -6.5;
      const pocketLevels =
        Math.abs(pocketTargetZ) > pocketMaxAp * 0.88 ? [-3.5, pocketTargetZ] : [pocketTargetZ];
      const pocketWaypoints: AutoCycleWaypoint[] = [
        {
          x: cx,
          y: cy,
          z: 16,
          speedMmSec: 120,
          switchTool: { categoryId: 'fraise_cylindrique', diameterMm: 12, flutesCount: 4, tipAngleDeg: 90 },
        },
      ];
      for (const pz of pocketLevels) {
        pocketWaypoints.push(
          { x: cx, y: cy, z: pz, speedMmSec: feedSpeed * 0.45 },
          { x: cx - 18, y: cy - 12, z: pz, speedMmSec: feedSpeed },
          { x: cx + 18, y: cy - 12, z: pz, speedMmSec: feedSpeed },
          { x: cx + 18, y: cy + 12, z: pz, speedMmSec: feedSpeed },
          { x: cx - 18, y: cy + 12, z: pz, speedMmSec: feedSpeed },
          { x: cx - 18, y: cy - 12, z: pz, speedMmSec: feedSpeed }
        );
      }
      pocketWaypoints.push({ x: cx - 18, y: cy - 12, z: 16, speedMmSec: 110 });

      setAutoCycle({
        type,
        stepIndex: 0,
        waypoints: [
          // 1. Face mill top pass
          {
            x: -22,
            y: W * 0.35,
            z: 10,
            speedMmSec: 120,
            switchTool: { categoryId: 'fraise_surfacer', diameterMm: 40, flutesCount: 5, tipAngleDeg: 45 },
          },
          { x: -22, y: W * 0.35, z: -1.2, speedMmSec: 80 },
          { x: L + 22, y: W * 0.35, z: -1.2, speedMmSec: feedSpeed * 1.2 },
          { x: L + 22, y: W * 0.65, z: -1.2, speedMmSec: 80 },
          { x: -22, y: W * 0.65, z: -1.2, speedMmSec: feedSpeed * 1.2 },
          { x: -22, y: W * 0.65, z: 16, speedMmSec: 120 },
          // 2. Central pocket with flat endmill (1 or 2 passes depending on material)
          ...pocketWaypoints,
          // 3. Ball-nose groove along Y
          {
            x: cx,
            y: 10,
            z: 16,
            speedMmSec: 120,
            switchTool: { categoryId: 'fraise_hemispherique', diameterMm: 8, flutesCount: 2, tipAngleDeg: 180 },
          },
          { x: cx, y: 10, z: -2.4, speedMmSec: 40 },
          { x: cx, y: W - 10, z: -2.4, speedMmSec: feedSpeed },
          { x: cx, y: W - 10, z: 16, speedMmSec: 110 },
          // 4. Two drilled holes
          {
            x: holeA.x,
            y: holeA.y,
            z: 16,
            speedMmSec: 120,
            switchTool: { categoryId: 'foret_helicoidal', diameterMm: 8.5, flutesCount: 2, tipAngleDeg: 118 },
          },
          { x: holeA.x, y: holeA.y, z: -8, speedMmSec: 28 },
          { x: holeA.x, y: holeA.y, z: 2, speedMmSec: 80 },
          { x: holeA.x, y: holeA.y, z: -18, speedMmSec: 28 },
          { x: holeA.x, y: holeA.y, z: 16, speedMmSec: 110 },
          { x: holeB.x, y: holeB.y, z: 16, speedMmSec: 120 },
          { x: holeB.x, y: holeB.y, z: -8, speedMmSec: 28 },
          { x: holeB.x, y: holeB.y, z: 2, speedMmSec: 80 },
          { x: holeB.x, y: holeB.y, z: -18, speedMmSec: 28 },
          { x: holeB.x, y: holeB.y, z: 18, speedMmSec: 110 },
        ],
      });
    }
  };

  const handleSelectToolCategory = (categoryId: ToolCategoryId) => {
    const spec = MILLING_TOOLS[categoryId];
    setTool((prev) => ({
      ...prev,
      categoryId,
      diameterMm: spec.defaultDiameterMm,
      flutesCount: spec.defaultFlutes,
      tipAngleDeg: spec.defaultTipAngleDeg,
      fluteLengthMm: spec.usefulCutLengthMm,
      toolStickoutMm: spec.defaultStickoutMm,
      threadPitchMm:
        categoryId === 'taraud_machine'
          ? (TAP_SPECS[spec.defaultDiameterMm]?.pitchMm ?? 1.5)
          : prev.threadPitchMm,
    }));
  };

  const metrics = useMemo(() => {
    void profileTick;
    return computeMachiningMetrics(
      stock,
      tool,
      params,
      heightMapRef.current,
      toolPos.z,
      isCuttingNow,
      collisionWarning,
      activeCutApMm,
      activeCollision
    );
  }, [
    stock,
    tool,
    params,
    toolPos.z,
    isCuttingNow,
    collisionWarning,
    activeCutApMm,
    activeCollision,
    profileTick,
  ]);

  const axisBounds = useMemo(() => getAxisTravelBounds(stock), [stock]);
  const activeToolSpec = MILLING_TOOLS[tool.categoryId];
  const activeMaterial = MATERIALS[stock.materialId];
  const selectedAnatomyPart = MILL_ANATOMY_PARTS.find((p) => p.id === selectedAnatomyId);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-8">
          <button
            onClick={() => setSection('simulator')}
            className="text-lg font-display font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
            FraisaLab 3 Axes
          </button>

          <nav className="flex items-center gap-5 sm:gap-7 overflow-x-auto text-sm font-medium">
            {[
              { id: 'simulator', label: 'Simulateur 3 axes' },
              { id: 'anatomy', label: 'Anatomie fraiseuse' },
              { id: 'tools', label: 'Fraises, forets & tarauds' },
              { id: 'cutting_theory', label: 'Coupe & copeaux' },
            ].map((item) => {
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setSection(item.id as AppSection)}
                  className={`py-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'border-sky-600 text-slate-900'
                      : 'border-transparent text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="shrink-0 flex items-center gap-2 relative">
            <button
              type="button"
              onClick={() => {
                const next = !shareMenuOpen;
                setShareMenuOpen(next);
                if (next) handleCopyShareLink();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title="Partager l'application sur un autre ordinateur"
            >
              <Share2 className="w-3.5 h-3.5 text-sky-600" />
              <span>Partager</span>
            </button>

            <button
              onClick={() => {
                resetWorkpiece();
                setSection('simulator');
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Nouveau brut</span>
            </button>

            {shareMenuOpen && (
              <div className="absolute right-0 top-full mt-2 w-80 sm:w-96 rounded-xl border border-slate-200 bg-white shadow-xl p-3.5 z-50 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900">
                    Utiliser l’application sur un autre ordinateur
                  </span>
                  <button
                    type="button"
                    onClick={() => setShareMenuOpen(false)}
                    className="p-0.5 rounded text-slate-400 hover:text-slate-700 cursor-pointer"
                    aria-label="Fermer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Ouvrez ce lien depuis n’importe quel poste (pensez à autoriser l’accès dans le menu Partager si nécessaire) :
                </p>
                <div className="flex items-center gap-1.5">
                  <input
                    ref={shareInputRef}
                    type="text"
                    readOnly
                    value={shareAppUrl}
                    onClick={(e) => e.currentTarget.select()}
                    className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 font-mono text-[11px] text-slate-800 focus:outline-none focus:border-sky-500"
                    aria-label="Lien de partage de l'application"
                  />
                  <button
                    type="button"
                    onClick={handleCopyShareLink}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      shareCopied
                        ? 'bg-emerald-600 text-white'
                        : 'bg-sky-600 text-white hover:bg-sky-700'
                    }`}
                  >
                    {shareCopied ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Copié</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copier</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-5">
        {section === 'simulator' && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* LEFT ZONE: 3D Vertical CNC Milling Stage */}
              <div className="lg:col-span-8 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-3.5 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => setSpindleRunning((v) => !v)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        spindleRunning
                          ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                          : 'bg-slate-200 text-slate-800 hover:bg-slate-300'
                      }`}
                    >
                      {spindleRunning ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                      <span>{spindleRunning ? 'Broche en rotation' : 'Broche arrêtée'}</span>
                    </button>

                    <button
                      onClick={() => setParams((p) => ({ ...p, coolantOn: !p.coolantOn }))}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                        params.coolantOn
                          ? 'bg-sky-50 border-sky-300 text-sky-800'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Droplets className="w-3.5 h-3.5" />
                      <span>Arrosage {params.coolantOn ? 'actif' : 'coupé'}</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => setBlockCollisions((v) => !v)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                        blockCollisions
                          ? 'bg-sky-50 border-sky-300 text-sky-900'
                          : 'bg-amber-50 border-amber-300 text-amber-900'
                      }`}
                    >
                      {blockCollisions ? (
                        <ShieldCheck className="w-3.5 h-3.5 text-sky-700" />
                      ) : (
                        <ShieldAlert className="w-3.5 h-3.5 text-amber-700" />
                      )}
                      <span>{blockCollisions ? 'Blocage collision actif' : 'Collision libre'}</span>
                    </button>

                    <button
                      onClick={() => setShowLoupe((v) => !v)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                        showLoupe
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Search className="w-3.5 h-3.5" />
                      <span>Coupe X-Z</span>
                    </button>

                    <button
                      onClick={() => {
                        setShowAnatomyPins((v) => !v);
                        if (showAnatomyPins) setSelectedAnatomyId(null);
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                        showAnatomyPins
                          ? 'bg-sky-600 text-white border-sky-600'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Repères fraiseuse</span>
                    </button>
                  </div>
                </div>

                {/* Live 3-Axis Milling Viewport */}
                <MillingViewport3D
                  stock={stock}
                  tool={tool}
                  params={params}
                  heightMapRef={heightMapRef}
                  machinedMaskRef={machinedMaskRef}
                  dirtyBoundsRef={dirtyBoundsRef}
                  chipsRef={chipsRef}
                  profileTick={profileTick}
                  toolPos={toolPos}
                  onToolMove={(nx, ny, nz) => moveToolAndCut(nx, ny, nz)}
                  axisZero={axisZero}
                  onZeroAxis={handleZeroAxis}
                  keyboardSpeedMmSec={keyboardSpeedMmSec}
                  metrics={metrics}
                  showLoupe={showLoupe}
                  showAnatomyPins={showAnatomyPins}
                  selectedAnatomyId={selectedAnatomyId}
                  onSelectAnatomy={setSelectedAnatomyId}
                  isAutoRunning={isMachineBusy}
                  spindleRunning={spindleRunning}
                  gcodeSegments={gcodeParseResult.segments}
                  showGCodePath={showToolpath3D && (controlTab === 'gcode' || gcodeSimStatus !== 'idle')}
                  activeGCodeLine={activeGCodeLine}
                />

                {collisionWarning ? (
                  <div
                    className={`flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-xs ${
                      activeCollision
                        ? 'border-rose-300 bg-rose-50 text-rose-950'
                        : 'border-amber-300 bg-amber-50 text-amber-900'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <AlertTriangle
                        className={`w-4 h-4 shrink-0 ${
                          activeCollision ? 'text-rose-600' : 'text-amber-600'
                        }`}
                      />
                      <span className="font-medium">{collisionWarning}</span>
                    </div>
                    {activeCollision && (
                      <button
                        onClick={() => {
                          const safePos = { ...toolPosRef.current, z: 16 };
                          toolPosRef.current = safePos;
                          setToolPos(safePos);
                          setActiveCollision(null);
                          setCollisionWarning(null);
                        }}
                        className="px-2.5 py-1 rounded bg-white border border-rose-200 text-rose-800 font-medium hover:bg-rose-100 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Dégager (+Z)
                      </button>
                    )}
                  </div>
                ) : (
                  metrics.passAlert &&
                  metrics.passAlert.level !== 'nominal' && (
                    <div
                      className={`flex items-center gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs ${
                        metrics.passAlert.level === 'critical'
                          ? 'border-rose-300 bg-rose-50 text-rose-950'
                          : 'border-amber-300 bg-amber-50 text-amber-900'
                      }`}
                    >
                      <AlertTriangle
                        className={`w-4 h-4 shrink-0 ${
                          metrics.passAlert.level === 'critical' ? 'text-rose-600' : 'text-amber-600'
                        }`}
                      />
                      <span className="font-medium">{metrics.passAlert.message}</span>
                    </div>
                  )
                )}

                {showAnatomyPins && (
                  <div className="rounded-xl border border-sky-200 bg-sky-50/70 px-4 py-3 text-sm">
                    {selectedAnatomyPart ? (
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <div className="text-xs text-sky-800 font-medium">
                            {selectedAnatomyPart.number} · {selectedAnatomyPart.subtitle}
                          </div>
                          <div className="font-semibold text-slate-900">
                            {selectedAnatomyPart.title}
                          </div>
                          <p className="text-xs text-slate-700 mt-0.5">{selectedAnatomyPart.role}</p>
                        </div>
                        <button
                          onClick={() => setSelectedAnatomyId(null)}
                          className="text-xs text-sky-700 hover:underline self-start sm:self-center whitespace-nowrap cursor-pointer"
                        >
                          Fermer
                        </button>
                      </div>
                    ) : (
                      <p className="text-xs text-sky-900">
                        Mode découverte actif : cliquez sur l’un des repères numérotés (01 à 07) sur la fraiseuse pour explorer chaque organe et ses axes X, Y, Z.
                      </p>
                    )}
                  </div>
                )}

                {/* Machining Cycles & Manual 3-Axis X / Y / Z Controls */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {/* Auto Cycles */}
                  <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-800">
                        Cycles automatiques 3 axes
                      </span>
                      <div className="flex items-center gap-2">
                        {autoCycle ? (
                          <button
                            onClick={() => setAutoCycle(null)}
                            className="text-xs font-medium text-rose-600 hover:text-rose-700 cursor-pointer"
                          >
                            Arrêter le cycle
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setControlTab('gcode')}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-700 hover:text-sky-800 cursor-pointer"
                          >
                            <FileCode2 className="w-3.5 h-3.5" />
                            <span>Programme ISO</span>
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        disabled={isMachineBusy}
                        onClick={() => startAutoCycle('surfacage')}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-sky-600 text-white hover:bg-sky-700 disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
                      >
                        Surfaçage (Z)
                      </button>
                      <button
                        disabled={isMachineBusy}
                        onClick={() => startAutoCycle('rainure_x')}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-100 text-slate-800 hover:bg-slate-200 disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
                      >
                        Rainure (X)
                      </button>
                      <button
                        disabled={isMachineBusy}
                        onClick={() => startAutoCycle('poche_rect')}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-100 text-slate-800 hover:bg-slate-200 disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
                      >
                        Poche X-Y
                      </button>
                      <button
                        disabled={isMachineBusy}
                        onClick={() => startAutoCycle('percage_taraudage')}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-100 text-slate-800 hover:bg-slate-200 disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
                      >
                        Percer + Tarauder
                      </button>
                      <button
                        disabled={isMachineBusy}
                        onClick={() => startAutoCycle('piece_complete')}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
                      >
                        Pièce multi-outils
                      </button>
                    </div>
                  </div>

                  {/* Manual X / Y / Z Axis Jog & Zeroing */}
                  <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div>
                        <span className="font-semibold text-slate-800">
                          Axes manuels (X / Y / Z)
                        </span>
                        <span className="ml-2 text-[10px] font-mono text-slate-400">
                          Course {TRAVEL_X_MM}×{TRAVEL_Y_MM}×{TRAVEL_Z_MM} mm
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        {(['x', 'y', 'z'] as const).map((ax) => {
                          const isZeroed =
                            ax === 'x'
                              ? axisZero.xMm !== null
                              : ax === 'y'
                              ? axisZero.yMm !== null
                              : axisZero.zMm !== null;
                          return (
                            <button
                              key={ax}
                              type="button"
                              onClick={() => handleZeroAxis(ax)}
                              className={`px-1.5 py-0.5 rounded border text-[11px] font-mono font-medium transition-colors cursor-pointer ${
                                isZeroed
                                  ? 'bg-sky-600 text-white border-sky-600'
                                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              {ax.toUpperCase()}=0
                            </button>
                          );
                        })}
                        <button
                          type="button"
                          disabled={isMachineBusy}
                          onClick={() => {
                            const safePos = { x: 0, y: 0, z: 14 };
                            setToolPos(safePos);
                            toolPosRef.current = safePos;
                            setActiveCollision(null);
                            setCollisionWarning(null);
                          }}
                          className="px-2 py-0.5 rounded border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                        >
                          Origine G54
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2.5">
                      <div>
                        <div className="flex justify-between text-[11px] text-slate-500 mb-1">
                          <span>X (G/D)</span>
                          <span className="font-mono text-slate-800">
                            {(axisZero.xMm !== null ? toolPos.x - axisZero.xMm : toolPos.x).toFixed(1)}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={axisBounds.minX}
                          max={axisBounds.maxX}
                          step={0.5}
                          disabled={isMachineBusy}
                          value={toolPos.x}
                          onChange={(e) =>
                            moveToolAndCut(parseFloat(e.target.value), toolPos.y, toolPos.z)
                          }
                          className="w-full precision-slider"
                          aria-label="Axe X gauche droite"
                        />
                      </div>

                      <div>
                        <div className="flex justify-between text-[11px] text-slate-500 mb-1">
                          <span>Y (Av/Ar)</span>
                          <span className="font-mono text-slate-800">
                            {(axisZero.yMm !== null ? toolPos.y - axisZero.yMm : toolPos.y).toFixed(1)}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={axisBounds.minY}
                          max={axisBounds.maxY}
                          step={0.5}
                          disabled={isMachineBusy}
                          value={toolPos.y}
                          onChange={(e) =>
                            moveToolAndCut(toolPos.x, parseFloat(e.target.value), toolPos.z)
                          }
                          className="w-full precision-slider"
                          aria-label="Axe Y avant arrière"
                        />
                      </div>

                      <div>
                        <div className="flex justify-between text-[11px] text-slate-500 mb-1">
                          <span>Z (Vert.)</span>
                          <span className="font-mono text-slate-800">
                            {(axisZero.zMm !== null ? toolPos.z - axisZero.zMm : toolPos.z).toFixed(1)}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={axisBounds.minZ}
                          max={axisBounds.maxZ}
                          step={0.5}
                          disabled={isMachineBusy}
                          value={toolPos.z}
                          onChange={(e) =>
                            moveToolAndCut(toolPos.x, toolPos.y, parseFloat(e.target.value))
                          }
                          className="w-full precision-slider"
                          aria-label="Axe Z vertical"
                        />
                      </div>
                    </div>

                    {/* Quick Z Plunge / Retract & Keyboard Speed */}
                    <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={isMachineBusy}
                          onClick={() => moveToolAndCut(toolPos.x, toolPos.y, toolPos.z - 1)}
                          className="inline-flex items-center gap-0.5 px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-800 font-mono text-[11px] cursor-pointer disabled:opacity-50"
                        >
                          <ArrowDown className="w-3 h-3" /> 1 mm
                        </button>
                        <button
                          type="button"
                          disabled={isMachineBusy}
                          onClick={() => moveToolAndCut(toolPos.x, toolPos.y, toolPos.z + 1)}
                          className="inline-flex items-center gap-0.5 px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-800 font-mono text-[11px] cursor-pointer disabled:opacity-50"
                        >
                          <ArrowUp className="w-3 h-3" /> 1 mm
                        </button>
                        <button
                          type="button"
                          disabled={isMachineBusy}
                          onClick={() => moveToolAndCut(toolPos.x, toolPos.y, 14)}
                          className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] cursor-pointer disabled:opacity-50"
                        >
                          Dégager Z
                        </button>
                      </div>

                      <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg">
                        {([10, 1, 0.1] as const).map((spd) => {
                          const active = keyboardSpeedMmSec === spd;
                          return (
                            <button
                              key={spd}
                              type="button"
                              onClick={() => setKeyboardSpeedMmSec(spd)}
                              className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-medium transition-colors whitespace-nowrap cursor-pointer ${
                                active
                                  ? 'bg-white text-slate-900 shadow-sm'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              {spd === 0.1 ? '0,1' : spd} mm/s
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* RIGHT ZONE: Control & Setup Deck */}
              <div className="lg:col-span-4 rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="grid grid-cols-4 border-b border-slate-200 bg-slate-50 p-1 gap-1">
                  <button
                    onClick={() => setControlTab('stock')}
                    className={`flex items-center justify-center gap-1 py-2 px-1.5 rounded-lg text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      controlTab === 'stock'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5 shrink-0" />
                    <span>Brut</span>
                  </button>
                  <button
                    onClick={() => setControlTab('tool')}
                    className={`flex items-center justify-center gap-1 py-2 px-1.5 rounded-lg text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      controlTab === 'tool'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Wrench className="w-3.5 h-3.5 shrink-0" />
                    <span>Outil</span>
                  </button>
                  <button
                    onClick={() => setControlTab('cutting')}
                    className={`flex items-center justify-center gap-1 py-2 px-1.5 rounded-lg text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      controlTab === 'cutting'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Sliders className="w-3.5 h-3.5 shrink-0" />
                    <span>Coupe</span>
                  </button>
                  <button
                    onClick={() => setControlTab('gcode')}
                    className={`flex items-center justify-center gap-1 py-2 px-1.5 rounded-lg text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      controlTab === 'gcode'
                        ? 'bg-white text-sky-700 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <FileCode2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Code ISO</span>
                  </button>
                </div>

                {/* Tab 1: Prismatic Stock & Vise */}
                {controlTab === 'stock' && (
                  <div className="p-4 space-y-5">
                    <div>
                      <label className="block text-xs font-semibold text-slate-800 mb-2">
                        Matériau du brut prismatique
                      </label>
                      <div className="grid grid-cols-2 gap-1.5">
                        {(Object.keys(MATERIALS) as MaterialId[]).map((matId) => {
                          const m = MATERIALS[matId];
                          const active = stock.materialId === matId;
                          return (
                            <button
                              key={matId}
                              onClick={() => setStock((s) => ({ ...s, materialId: matId }))}
                              className={`text-left px-3 py-2 rounded-lg border text-xs transition-colors cursor-pointer ${
                                active
                                  ? 'border-sky-600 bg-sky-50 text-sky-950 font-medium'
                                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              <div className="truncate">{m.name}</div>
                              <div className="text-[11px] font-mono text-slate-500">
                                Vc {m.recommendedVcMin}–{m.recommendedVcMax} m/min
                              </div>
                            </button>
                          );
                        })}
                      </div>
                      <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                        {activeMaterial.chipDescription}
                      </p>
                    </div>

                    <div className="space-y-4 pt-2 border-t border-slate-100">
                      <div>
                        <div className="flex items-center justify-between gap-2 text-xs mb-1.5">
                          <label htmlFor="stock-x" className="font-semibold text-slate-800">
                            Longueur X (40–300 mm)
                          </label>
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min={MIN_STOCK_X_MM}
                              max={MAX_STOCK_X_MM}
                              step={1}
                              value={stock.lengthXMm}
                              onChange={(e) => {
                                const val = parseInt(e.target.value, 10);
                                if (!Number.isNaN(val)) {
                                  setStock((s) => ({
                                    ...s,
                                    lengthXMm: Math.max(MIN_STOCK_X_MM, Math.min(MAX_STOCK_X_MM, val)),
                                  }));
                                }
                              }}
                              aria-label="Valeur longueur X en mm"
                              className="w-16 px-1.5 py-0.5 rounded border border-slate-200 font-mono text-right font-semibold text-sky-700"
                            />
                            <span className="font-mono text-[11px] text-slate-500">mm</span>
                          </div>
                        </div>
                        <input
                          id="stock-x"
                          type="range"
                          min={MIN_STOCK_X_MM}
                          max={MAX_STOCK_X_MM}
                          step={1}
                          value={stock.lengthXMm}
                          onChange={(e) =>
                            setStock((s) => ({ ...s, lengthXMm: parseInt(e.target.value, 10) }))
                          }
                          className="w-full precision-slider"
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between gap-2 text-xs mb-1.5">
                          <label htmlFor="stock-y" className="font-semibold text-slate-800">
                            Largeur Y (40–250 mm)
                          </label>
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min={MIN_STOCK_Y_MM}
                              max={MAX_STOCK_Y_MM}
                              step={1}
                              value={stock.widthYMm}
                              onChange={(e) => {
                                const val = parseInt(e.target.value, 10);
                                if (!Number.isNaN(val)) {
                                  setStock((s) => ({
                                    ...s,
                                    widthYMm: Math.max(MIN_STOCK_Y_MM, Math.min(MAX_STOCK_Y_MM, val)),
                                  }));
                                }
                              }}
                              aria-label="Valeur largeur Y en mm"
                              className="w-16 px-1.5 py-0.5 rounded border border-slate-200 font-mono text-right font-semibold text-sky-700"
                            />
                            <span className="font-mono text-[11px] text-slate-500">mm</span>
                          </div>
                        </div>
                        <input
                          id="stock-y"
                          type="range"
                          min={MIN_STOCK_Y_MM}
                          max={MAX_STOCK_Y_MM}
                          step={1}
                          value={stock.widthYMm}
                          onChange={(e) =>
                            setStock((s) => ({ ...s, widthYMm: parseInt(e.target.value, 10) }))
                          }
                          className="w-full precision-slider"
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between gap-2 text-xs mb-1.5">
                          <label htmlFor="stock-z" className="font-semibold text-slate-800">
                            Épaisseur Z (20–200 mm)
                          </label>
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min={MIN_STOCK_Z_MM}
                              max={MAX_STOCK_Z_MM}
                              step={1}
                              value={stock.heightZMm}
                              onChange={(e) => {
                                const val = parseInt(e.target.value, 10);
                                if (!Number.isNaN(val)) {
                                  setStock((s) => ({
                                    ...s,
                                    heightZMm: Math.max(MIN_STOCK_Z_MM, Math.min(MAX_STOCK_Z_MM, val)),
                                  }));
                                }
                              }}
                              aria-label="Valeur épaisseur Z en mm"
                              className="w-16 px-1.5 py-0.5 rounded border border-slate-200 font-mono text-right font-semibold text-sky-700"
                            />
                            <span className="font-mono text-[11px] text-slate-500">mm</span>
                          </div>
                        </div>
                        <input
                          id="stock-z"
                          type="range"
                          min={MIN_STOCK_Z_MM}
                          max={MAX_STOCK_Z_MM}
                          step={1}
                          value={stock.heightZMm}
                          onChange={(e) =>
                            setStock((s) => ({ ...s, heightZMm: parseInt(e.target.value, 10) }))
                          }
                          className="w-full precision-slider"
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between text-xs mb-1.5">
                          <label htmlFor="vise-clamp" className="font-semibold text-slate-800">
                            Prise en mors d’étau
                          </label>
                          <span className="font-mono font-semibold text-sky-700">
                            {stock.viseClampingHeightMm} mm
                          </span>
                        </div>
                        <input
                          id="vise-clamp"
                          type="range"
                          min={6}
                          max={18}
                          step={1}
                          value={stock.viseClampingHeightMm}
                          onChange={(e) =>
                            setStock((s) => ({
                              ...s,
                              viseClampingHeightMm: parseInt(e.target.value, 10),
                            }))
                          }
                          className="w-full precision-slider"
                        />
                        <div className="flex justify-between text-[11px] font-mono text-slate-400 mt-1">
                          <span>6 mm (Cales 16 mm)</span>
                          <span>18 mm (Cales 4 mm)</span>
                        </div>
                      </div>

                      <div
                        className={`rounded-lg border px-3 py-2.5 text-xs flex items-start gap-2 ${
                          metrics.stabilityStatus === 'critical'
                            ? 'border-rose-200 bg-rose-50 text-rose-900'
                            : metrics.stabilityStatus === 'warning'
                            ? 'border-amber-200 bg-amber-50 text-amber-900'
                            : 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        }`}
                      >
                        {metrics.stabilityStatus === 'nominal' ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                        )}
                        <div>
                          <div className="font-semibold">{metrics.stabilityLabel}</div>
                          <div className="mt-0.5 opacity-90">
                            Cales sous pièce :{' '}
                            <span className="font-mono">
                              {(22 - stock.viseClampingHeightMm).toFixed(0)} mm
                            </span>{' '}
                            · Dégagement hors mors :{' '}
                            <span className="font-mono">
                              {(stock.heightZMm - stock.viseClampingHeightMm).toFixed(1)} mm
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Tab 2: Milling Cutters, Drills, and Taps */}
                {controlTab === 'tool' && (
                  <div className="p-4 space-y-4">
                    {/* Machine Magazine Quick Load & Include Current Tool */}
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-900">
                          Magasin machine ({Object.keys(toolMagazine).length} postes)
                        </span>
                        {quickMagFeedback && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                            <Check className="w-3 h-3" />
                            {quickMagFeedback}
                          </span>
                        )}
                      </div>

                      <select
                        aria-label="Charger un outil du magasin"
                        value=""
                        onChange={(e) => {
                          const tNum = parseInt(e.target.value, 10);
                          const preset = toolMagazine[tNum];
                          if (preset) {
                            setTool({ ...preset.config });
                            setQuickMagSlot(tNum);
                          }
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 focus:outline-none focus:border-sky-500 cursor-pointer"
                      >
                        <option value="">
                          Monter depuis le magasin (T01–T99)…
                        </option>
                        {Object.values(toolMagazine)
                          .sort((a, b) => a.tNumber - b.tNumber)
                          .map((preset) => (
                            <option key={preset.tNumber} value={preset.tNumber}>
                              {preset.label}
                            </option>
                          ))}
                      </select>

                      <div className="pt-1.5 border-t border-slate-200/80 space-y-1.5">
                        <div className="text-[11px] font-medium text-slate-600">
                          Inclure l’outil ci-dessous dans mon magasin :
                        </div>
                        <div className="flex items-center gap-1.5">
                          <div className="relative w-16 shrink-0">
                            <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 font-mono text-[11px] font-bold text-slate-500">
                              T
                            </span>
                            <input
                              type="number"
                              min={1}
                              max={99}
                              step={1}
                              value={quickMagSlot}
                              onChange={(e) =>
                                setQuickMagSlot(
                                  Math.max(1, Math.min(99, parseInt(e.target.value, 10) || 1))
                                )
                              }
                              aria-label="Poste T du magasin"
                              className="w-full pl-5 pr-1.5 py-1 rounded-lg border border-slate-200 bg-white font-mono text-xs font-semibold text-slate-900 focus:outline-none focus:border-sky-500"
                            />
                          </div>
                          <input
                            type="text"
                            value={quickMagName}
                            onChange={(e) => setQuickMagName(e.target.value)}
                            placeholder="Nom (optionnel)..."
                            aria-label="Nom personnalisé de l'outil"
                            className="flex-1 min-w-0 px-2 py-1 rounded-lg border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:border-sky-500"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const slotUsed = quickMagSlot;
                              handleSaveMagazineTool(slotUsed, tool, quickMagName);
                              setQuickMagName('');
                              setQuickMagFeedback(
                                `T${String(slotUsed).padStart(2, '0')} enregistré`
                              );
                              if (quickMagTimerRef.current !== null) {
                                window.clearTimeout(quickMagTimerRef.current);
                              }
                              quickMagTimerRef.current = window.setTimeout(() => {
                                setQuickMagFeedback(null);
                                quickMagTimerRef.current = null;
                              }, 2200);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                            <span>Inclure</span>
                          </button>
                        </div>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                        Outil monté en broche (Porte-pince ER32)
                      </label>
                      <div className="grid grid-cols-1 gap-1.5">
                        {TOOL_LIST.map((item) => {
                          const active = tool.categoryId === item.id;
                          return (
                            <button
                              key={item.id}
                              onClick={() => handleSelectToolCategory(item.id)}
                              className={`text-left px-3 py-2 rounded-lg border text-xs transition-colors cursor-pointer ${
                                active
                                  ? 'border-sky-600 bg-sky-50 text-sky-950'
                                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold truncate">{item.name}</span>
                                <span className="font-mono text-[11px] text-slate-500 shrink-0">
                                  {item.isoCode}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 truncate mt-0.5">
                                {item.shortRole}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <ToolGeometryPreview tool={tool} compact />

                    <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                      <span className="text-slate-600">Passe axiale max ({activeMaterial.name})</span>
                      <strong className="font-mono text-slate-900">
                        ap max = {metrics.toolMaxApMm.toFixed(1)} mm · Lc {tool.fluteLengthMm} mm
                      </strong>
                    </div>

                    {/* Diameter / Thread size in 0.1 mm increments */}
                    <DiameterTenthControl
                      categoryId={tool.categoryId}
                      diameterMm={tool.diameterMm}
                      threadPitchMm={tool.threadPitchMm}
                      onChangeDiameter={(nextD, nextPitch) =>
                        setTool((t) => ({
                          ...t,
                          diameterMm: nextD,
                          threadPitchMm: nextPitch ?? t.threadPitchMm,
                        }))
                      }
                      onChangeThreadPitch={(nextPitch) =>
                        setTool((t) => ({ ...t, threadPitchMm: nextPitch }))
                      }
                    />

                    {/* Flutes count Z */}
                    {activeToolSpec.allowedFlutes.length > 1 && (
                      <div>
                        <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                          Nombre de dents / goujures (Z)
                        </label>
                        <div className="flex gap-1.5">
                          {activeToolSpec.allowedFlutes.map((z) => (
                            <button
                              key={z}
                              onClick={() => setTool((t) => ({ ...t, flutesCount: z }))}
                              className={`flex-1 py-1.5 rounded-lg border text-xs font-mono font-medium cursor-pointer ${
                                tool.flutesCount === z
                                  ? 'bg-sky-600 text-white border-sky-600'
                                  : 'bg-slate-50 text-slate-700 border-slate-200'
                              }`}
                            >
                              Z = {z}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Tip / Approach angle */}
                    {activeToolSpec.allowedTipAnglesDeg.length > 1 && (
                      <div>
                        <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                          {tool.categoryId === 'foret_helicoidal'
                            ? 'Angle de pointe du foret'
                            : 'Angle d’attaque (κr)'}
                        </label>
                        <div className="flex gap-1.5">
                          {activeToolSpec.allowedTipAnglesDeg.map((ang) => (
                            <button
                              key={ang}
                              onClick={() => setTool((t) => ({ ...t, tipAngleDeg: ang }))}
                              className={`flex-1 py-1.5 rounded-lg border text-xs font-mono font-medium cursor-pointer ${
                                tool.tipAngleDeg === ang
                                  ? 'bg-sky-600 text-white border-sky-600'
                                  : 'bg-slate-50 text-slate-700 border-slate-200'
                              }`}
                            >
                              {ang}°
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Flute Length (Lc) & Tool Stickout */}
                    <div className="space-y-3 pt-2 border-t border-slate-100">
                      <div>
                        <div className="flex items-center justify-between text-xs mb-1">
                          <label htmlFor="flute-len" className="font-semibold text-slate-800">
                            Longueur de goujure (Lc)
                          </label>
                          <span className="font-mono font-semibold text-sky-700">
                            {tool.fluteLengthMm} mm
                          </span>
                        </div>
                        <input
                          id="flute-len"
                          type="range"
                          min={activeToolSpec.minFluteLengthMm}
                          max={activeToolSpec.maxFluteLengthMm}
                          step={1}
                          value={tool.fluteLengthMm}
                          onChange={(e) => {
                            const nextLc = parseInt(e.target.value, 10);
                            setTool((t) => ({
                              ...t,
                              fluteLengthMm: nextLc,
                              toolStickoutMm: Math.max(t.toolStickoutMm, nextLc + 4),
                            }));
                          }}
                          className="w-full precision-slider"
                        />
                        <div className="flex justify-between text-[11px] font-mono text-slate-400 mt-0.5">
                          <span>{activeToolSpec.minFluteLengthMm} mm</span>
                          <span>{activeToolSpec.maxFluteLengthMm} mm</span>
                        </div>
                      </div>

                      <div>
                        <div className="flex items-center justify-between text-xs mb-1">
                          <label htmlFor="tool-stickout" className="font-semibold text-slate-800">
                            Sortie d’outil (hors porte-pince)
                          </label>
                          <span className="font-mono font-semibold text-sky-700">
                            {tool.toolStickoutMm} mm (L/D {metrics.toolOverhangRatioLD.toFixed(1)})
                          </span>
                        </div>
                        <input
                          id="tool-stickout"
                          type="range"
                          min={Math.max(activeToolSpec.minStickoutMm, tool.fluteLengthMm + 4)}
                          max={activeToolSpec.maxStickoutMm}
                          step={1}
                          value={Math.max(tool.toolStickoutMm, tool.fluteLengthMm + 4)}
                          onChange={(e) => {
                            const nextStickout = parseInt(e.target.value, 10);
                            setTool((t) => ({
                              ...t,
                              toolStickoutMm: Math.max(nextStickout, t.fluteLengthMm + 4),
                            }));
                          }}
                          className="w-full precision-slider"
                        />
                        <div className="flex justify-between text-[11px] font-mono text-slate-400 mt-0.5">
                          <span>Court &amp; rigide ({Math.max(activeToolSpec.minStickoutMm, tool.fluteLengthMm + 4)} mm)</span>
                          <span>Long ({activeToolSpec.maxStickoutMm} mm)</span>
                        </div>
                      </div>
                    </div>

                    {/* Coating */}
                    <div>
                      <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                        Nuance / Revêtement
                      </label>
                      <div className="grid grid-cols-3 gap-1.5 text-xs">
                        {[
                          { id: 'carbide_tialn', label: 'Carbure TiAlN' },
                          { id: 'carbide_tin', label: 'Carbure TiN' },
                          { id: 'hss', label: 'HSS-Co' },
                        ].map((c) => (
                          <button
                            key={c.id}
                            onClick={() =>
                              setTool((t) => ({
                                ...t,
                                coating: c.id as ActiveToolConfig['coating'],
                              }))
                            }
                            className={`py-1.5 px-2 rounded-lg border font-medium whitespace-nowrap cursor-pointer ${
                              tool.coating === c.id
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-slate-50 text-slate-700 border-slate-200'
                            }`}
                          >
                            {c.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* Tab 3: Cutting Parameters & Chips */}
                {controlTab === 'cutting' && (
                  <div className="p-4 space-y-5">
                    <div>
                      <div className="flex items-center justify-between text-xs mb-1.5">
                        <label htmlFor="spindle-rpm" className="font-semibold text-slate-800">
                          Fréquence de rotation broche (N)
                        </label>
                        <span className="font-mono font-semibold text-sky-700">
                          {params.spindleRpm} tr/min
                        </span>
                      </div>
                      <input
                        id="spindle-rpm"
                        type="range"
                        min={500}
                        max={8000}
                        step={100}
                        value={params.spindleRpm}
                        onChange={(e) =>
                          setParams((p) => ({ ...p, spindleRpm: parseInt(e.target.value, 10) }))
                        }
                        className="w-full precision-slider"
                      />
                      <div className="flex justify-between text-[11px] font-mono text-slate-500 mt-1">
                        <span>Vc : {metrics.cuttingSpeedVc.toFixed(0)} m/min</span>
                        <span>
                          Conseillé : {activeMaterial.recommendedVcMin}–{activeMaterial.recommendedVcMax}
                        </span>
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-xs mb-1.5">
                        <label htmlFor="feed-tooth" className="font-semibold text-slate-800">
                          Avance par dent (fz)
                        </label>
                        <span className="font-mono font-semibold text-sky-700">
                          {params.feedPerToothMm.toFixed(2)} mm/dent
                        </span>
                      </div>
                      <input
                        id="feed-tooth"
                        type="range"
                        min={0.02}
                        max={0.22}
                        step={0.01}
                        value={params.feedPerToothMm}
                        onChange={(e) =>
                          setParams((p) => ({ ...p, feedPerToothMm: parseFloat(e.target.value) }))
                        }
                        className="w-full precision-slider"
                      />
                      <div className="flex justify-between text-[11px] font-mono text-slate-500 mt-1">
                        <span>Vf = {metrics.feedRateVfMmMin.toFixed(0)} mm/min</span>
                        <span>Z = {tool.flutesCount} dents</span>
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-xs mb-1.5">
                        <label htmlFor="depth-ap" className="font-semibold text-slate-800">
                          Passe axiale Z (ap auto)
                        </label>
                        <span
                          className={`font-mono font-semibold ${
                            params.axialDepthApMm > metrics.toolMaxApMm + 0.05
                              ? 'text-rose-700'
                              : 'text-sky-700'
                          }`}
                        >
                          {params.axialDepthApMm.toFixed(1)} mm
                        </span>
                      </div>
                      <input
                        id="depth-ap"
                        type="range"
                        min={0.5}
                        max={Math.min(
                          tool.fluteLengthMm,
                          Math.max(metrics.toolMaxApMm + 2, Math.round(metrics.toolMaxApMm * 1.5 * 2) / 2)
                        )}
                        step={0.5}
                        value={Math.min(tool.fluteLengthMm, params.axialDepthApMm)}
                        onChange={(e) =>
                          setParams((p) => ({ ...p, axialDepthApMm: parseFloat(e.target.value) }))
                        }
                        className="w-full precision-slider"
                      />
                      <div className="flex justify-between text-[11px] font-mono text-slate-500 mt-1">
                        <span>0,5 mm</span>
                        <span>
                          Max {activeMaterial.name} : {metrics.toolMaxApMm.toFixed(1)} mm
                        </span>
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-xs mb-1.5">
                        <label htmlFor="step-ae" className="font-semibold text-slate-800">
                          Engagement radial (ae / D)
                        </label>
                        <span
                          className={`font-mono font-semibold ${
                            params.radialStepAePercent > activeMaterial.recommendedAeMaxPercent &&
                            params.axialDepthApMm >= metrics.toolMaxApMm * 0.5
                              ? 'text-amber-700'
                              : 'text-sky-700'
                          }`}
                        >
                          {params.radialStepAePercent}% ({metrics.effectiveAeMm.toFixed(1)} mm)
                        </span>
                      </div>
                      <input
                        id="step-ae"
                        type="range"
                        min={15}
                        max={100}
                        step={5}
                        value={params.radialStepAePercent}
                        onChange={(e) =>
                          setParams((p) => ({
                            ...p,
                            radialStepAePercent: parseInt(e.target.value, 10),
                          }))
                        }
                        className="w-full precision-slider"
                      />
                      <div className="flex justify-between text-[11px] font-mono text-slate-500 mt-1">
                        <span>15% (finition)</span>
                        <span>Conseillé {activeMaterial.name} : ≤ {activeMaterial.recommendedAeMaxPercent}%</span>
                      </div>
                    </div>

                    {metrics.passAlert && (
                      <div
                        className={`rounded-lg border px-3 py-2.5 text-xs flex items-start gap-2 ${
                          metrics.passAlert.level === 'critical'
                            ? 'border-rose-200 bg-rose-50 text-rose-900'
                            : metrics.passAlert.level === 'warning'
                            ? 'border-amber-200 bg-amber-50 text-amber-900'
                            : 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        }`}
                      >
                        {metrics.passAlert.level === 'nominal' ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        ) : (
                          <AlertTriangle
                            className={`w-4 h-4 shrink-0 mt-0.5 ${
                              metrics.passAlert.level === 'critical' ? 'text-rose-600' : 'text-amber-600'
                            }`}
                          />
                        )}
                        <span className="font-medium leading-relaxed">{metrics.passAlert.message}</span>
                      </div>
                    )}

                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-2 text-xs">
                      <div className="font-semibold text-slate-900">
                        Régime et ration de copeaux
                      </div>
                      <p className="text-slate-700">{metrics.chipRegimeLabel}</p>
                      <div className="grid grid-cols-2 gap-2 pt-1 font-mono text-[11px] text-slate-600">
                        <div>
                          Avance Vf : <strong className="text-slate-900">{metrics.feedRateVfMmMin.toFixed(0)} mm/min</strong>
                        </div>
                        <div>
                          Débit Q : <strong className="text-slate-900">{metrics.mrrCm3Min.toFixed(1)} cm³/min</strong>
                        </div>
                        <div>
                          Effort Fc : <strong className="text-slate-900">{metrics.cuttingForceN.toFixed(0)} N</strong>
                        </div>
                        <div>
                          Puissance : <strong className="text-slate-900">{metrics.cuttingPowerKw.toFixed(2)} kW</strong>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Tab 4: ISO G-Code Program Loader, Simulator & Saved Library */}
                {controlTab === 'gcode' && (
                  <GCodeProgramPanel
                    programName={programName}
                    onProgramNameChange={setProgramName}
                    programDescription={programDescription}
                    onProgramDescriptionChange={setProgramDescription}
                    activeProgramId={activeProgramId}
                    gcodeText={gcodeText}
                    onGcodeTextChange={(nextText) => {
                      setGcodeText(nextText);
                      if (gcodeSimStatus !== 'idle') {
                        setGcodeSimStatus('idle');
                        setGcodeStepIndex(0);
                        setGcodeSubPtIndex(0);
                      }
                    }}
                    parseResult={gcodeParseResult}
                    simStatus={gcodeSimStatus}
                    activeLineIndex={activeGCodeLine}
                    currentStepIndex={gcodeStepIndex}
                    simSpeed={gcodeSimSpeed}
                    onSimSpeedChange={setGcodeSimSpeed}
                    showToolpath3D={showToolpath3D}
                    onToggleToolpath3D={() => setShowToolpath3D((v) => !v)}
                    resetStockOnStart={resetStockOnStart}
                    onToggleResetStockOnStart={() => setResetStockOnStart((v) => !v)}
                    onStartSim={handleStartGCodeSim}
                    onPauseSim={handlePauseGCodeSim}
                    onStepSim={handleStepGCodeSim}
                    onStopSim={handleStopGCodeSim}
                    savedPrograms={savedPrograms}
                    onSaveProgram={handleSaveProgram}
                    onLoadProgram={handleLoadProgram}
                    onDeleteProgram={handleDeleteProgram}
                    onNewProgram={handleNewProgram}
                    onExportNcFile={handleExportNcFile}
                    onGenerateFromCycle={handleGenerateFromCycle}
                    toolMagazine={toolMagazine}
                    activeTool={tool}
                    onEquipTool={(nextTool) => {
                      toolRef.current = nextTool;
                      setTool(nextTool);
                    }}
                    onSaveMagazineTool={handleSaveMagazineTool}
                    onDeleteMagazineTool={handleDeleteMagazineTool}
                    onResetMagazineDefaults={handleResetMagazineDefaults}
                  />
                )}
              </div>
            </div>

            {/* Full-Width 4-Column Telemetry Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="text-xs text-slate-500">Débit de copeaux (Q)</div>
                <div className="mt-1 text-xl font-mono font-semibold text-slate-900">
                  {metrics.mrrCm3Min.toFixed(1)}{' '}
                  <span className="text-xs font-normal text-slate-500">cm³/min</span>
                </div>
                <div className="mt-1 text-xs text-slate-600 font-mono">
                  Vf = {metrics.feedRateVfMmMin.toFixed(0)} mm/min · ap {metrics.effectiveApMm.toFixed(1)} mm
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="text-xs text-slate-500">Matière fraisée (Copeaux)</div>
                <div className="mt-1 text-xl font-mono font-semibold text-slate-900">
                  {metrics.totalRemovedCm3.toFixed(1)}{' '}
                  <span className="text-xs font-normal text-slate-500">cm³</span>
                  <span className="text-sm font-normal text-slate-500 ml-2">
                    ({metrics.totalRemovedGrams.toFixed(0)} g)
                  </span>
                </div>
                <div className="mt-1 text-xs text-slate-600 font-mono">
                  {metrics.removedPercent.toFixed(1)}% du volume brut initial
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="text-xs text-slate-500">Vitesse &amp; Effort de coupe</div>
                <div className="mt-1 text-xl font-mono font-semibold text-slate-900">
                  {metrics.cuttingSpeedVc.toFixed(0)}{' '}
                  <span className="text-xs font-normal text-slate-500">m/min</span>
                  <span className="text-sm font-normal text-slate-500 ml-2">
                    Fc {metrics.cuttingForceN.toFixed(0)} N
                  </span>
                </div>
                <div className="mt-1 text-xs text-slate-600 font-mono">
                  Puissance {metrics.cuttingPowerKw.toFixed(2)} kW · Ø{formatDiameterMm(tool.diameterMm)} mm
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="text-xs text-slate-500">Rigidité outil &amp; Étau</div>
                <div className="mt-1 flex items-center gap-2">
                  <span className="text-xl font-mono font-semibold text-slate-900">
                    L/D {metrics.toolOverhangRatioLD.toFixed(2)}
                  </span>
                  <span
                    className={`text-xs font-medium ${
                      metrics.stabilityStatus === 'critical'
                        ? 'text-rose-700'
                        : metrics.stabilityStatus === 'warning'
                        ? 'text-amber-700'
                        : 'text-emerald-700'
                    }`}
                  >
                    {metrics.stabilityStatus === 'critical'
                      ? '▲ Critique'
                      : metrics.stabilityStatus === 'warning'
                      ? '▲ Vigilance'
                      : '● Stable'}
                  </span>
                </div>
                <div className="mt-1 text-xs text-slate-600 font-mono">
                  Flèche δ = {metrics.toolDeflectionMm.toFixed(3)} mm · Mors {stock.viseClampingHeightMm} mm
                </div>
              </div>
            </div>
          </div>
        )}

        {section === 'anatomy' && (
          <LatheAnatomyView
            onOpenSimulatorWithPins={(partId) => {
              setShowAnatomyPins(true);
              setSelectedAnatomyId(partId);
              setSection('simulator');
            }}
          />
        )}

        {section === 'tools' && (
          <StandardToolsCatalog
            activeTool={tool}
            onEquipTool={(nextTool) => {
              setTool(nextTool);
              setControlTab('tool');
              setSection('simulator');
            }}
            toolMagazine={toolMagazine}
            onSaveToMagazine={(tNumber, nextTool) => {
              handleSaveMagazineTool(tNumber, nextTool);
            }}
          />
        )}

        {section === 'cutting_theory' && (
          <CuttingParamsGuide
            stock={stock}
            tool={tool}
            params={params}
            metrics={metrics}
          />
        )}
      </main>
    </div>
  );
}
