import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  GRID_STEP_MM,
  MATERIALS,
  MILL_ANATOMY_PARTS,
  MILLING_TOOLS,
} from '../data/latheData';
import {
  getToolBottomOffsetZ,
  GRID_NX,
  GRID_NY,
  gridIndex,
} from '../engine/cuttingEngine';
import {
  ActiveToolConfig,
  AxisZeroOffset,
  ChipParticle,
  CuttingParams,
  GCodeToolpathSegment,
  MachiningMetrics,
  StockConfig,
  ToolPos3D,
} from '../types/lathe';

export interface WorkpieceDirtyBounds {
  fullRebuild: boolean;
  ixMin: number;
  ixMax: number;
  iyMin: number;
  iyMax: number;
}

interface MillingViewport3DProps {
  stock: StockConfig;
  tool: ActiveToolConfig;
  params: CuttingParams;
  heightMapRef: React.MutableRefObject<Float32Array>;
  machinedMaskRef: React.MutableRefObject<Uint8Array>;
  dirtyBoundsRef: React.MutableRefObject<WorkpieceDirtyBounds>;
  chipsRef: React.MutableRefObject<ChipParticle[]>;
  profileTick: number;
  toolPos: ToolPos3D;
  onToolMove: (nextX: number, nextY: number, nextZ: number) => void;
  axisZero: AxisZeroOffset;
  onZeroAxis: (axis: 'x' | 'y' | 'z' | 'reset') => void;
  keyboardSpeedMmSec: number;
  metrics: MachiningMetrics;
  showLoupe: boolean;
  showAnatomyPins: boolean;
  selectedAnatomyId: string | null;
  onSelectAnatomy: (id: string | null) => void;
  isAutoRunning: boolean;
  spindleRunning: boolean;
  gcodeSegments?: GCodeToolpathSegment[];
  showGCodePath?: boolean;
  activeGCodeLine?: number | null;
}

type CameraPreset = 'three_quarter' | 'top' | 'front_xz';

interface Chip3DRot {
  rx: number;
  ry: number;
  rz: number;
}

// Fixed machine table & vise coordinates (world Three.js Y)
const TABLE_TOP_Y = -68;
const VISE_BASE_H = 14;
const VISE_SLIDE_TOP_Y = TABLE_TOP_Y + VISE_BASE_H; // -54: top surface of vise bed where jaws sit
const JAW_H = 22;
const JAW_TOP_Y = VISE_SLIDE_TOP_Y + JAW_H; // -32: fixed top edge of vise jaws

function getStockTopWorldY(st: StockConfig): number {
  const stockBottomY = JAW_TOP_Y - st.viseClampingHeightMm;
  return stockBottomY + st.heightZMm;
}

// Module-level scratch math objects (zero GC allocations inside animation loop)
const _scratchVec = new THREE.Vector3();
const _scratchRayOrigin = new THREE.Vector2();
const _scratchRaycaster = new THREE.Raycaster();
const _xyCuttingPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const _xzVerticalPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
const _scratchHit = new THREE.Vector3();
const _scratchMatrix = new THREE.Matrix4();
const _scratchPos = new THREE.Vector3();
const _scratchQuat = new THREE.Quaternion();
const _scratchEuler = new THREE.Euler();
const _scratchScale = new THREE.Vector3();
const _scratchColor = new THREE.Color();

const MAX_CHIPS_RENDER = 260;

function detectSoftwareWebGL(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return false;
    const renderer = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '').toLowerCase();
    return (
      renderer.includes('swiftshader') ||
      renderer.includes('llvmpipe') ||
      renderer.includes('softpipe') ||
      renderer.includes('warp') ||
      renderer.includes('microsoft basic render')
    );
  } catch {
    return false;
  }
}

/**
 * Generates a high-polygon sculpted 3D right-hand helical-fluted cutter BufferGeometry with:
 * - Right-hand inclined helical flutes (hélice à droite, slanting bottom-left to top-right on front)
 * - Sharp cutting edges oriented for clockwise M03 spindle rotation
 * - Optional end-cutting bottom teeth for flat end mills
 */
function buildHelicalFlutedGeometry(opts: {
  height: number;
  maxRadius: number;
  flutesCount: number;
  helixAngleDeg: number;
  fluteDepthRatio: number;
  radiusAtY: (y: number) => number;
  toothColorHex: string;
  fluteColorHex: string;
  includeEndTeeth?: boolean;
  radialSegs?: number;
  axialSegs?: number;
}): THREE.BufferGeometry {
  const {
    height,
    maxRadius,
    flutesCount,
    helixAngleDeg,
    fluteDepthRatio,
    radiusAtY,
    toothColorHex,
    fluteColorHex,
    includeEndTeeth = false,
    radialSegs = 144,
    axialSegs = 72,
  } = opts;

  const twistRadPerMm =
    Math.tan((helixAngleDeg * Math.PI) / 180) / Math.max(2.2, maxRadius);
  const cols = radialSegs + 1;
  const rows = axialSegs + 1;

  const sideVertCount = rows * cols;
  const bottomCenterIdx = sideVertCount;
  const bottomRingStart = sideVertCount + 1;
  const bottomRingVerts = includeEndTeeth ? radialSegs + 1 : 0;
  const topCenterIdx = sideVertCount + 1 + bottomRingVerts;
  const topRingStart = topCenterIdx + 1;
  const totalVerts = topRingStart + radialSegs + 1;

  const positions = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  const indices: number[] = [];

  const toothCol = new THREE.Color(toothColorHex);
  const fluteCol = new THREE.Color(fluteColorHex);
  const edgeCol = toothCol.clone().lerp(new THREE.Color('#ffffff'), 0.24);
  const tmpCol = new THREE.Color();

  for (let iy = 0; iy <= axialSegs; iy++) {
    const y = (iy / axialSegs) * height;
    const envR = Math.max(0.05, radiusAtY(y));
    const tipBlend = Math.min(1, envR / Math.max(0.4, maxRadius * 0.28));

    for (let ia = 0; ia <= radialSegs; ia++) {
      const theta = (ia / radialSegs) * Math.PI * 2;
      // +twistRadPerMm * y => theta(y) = phi - twist*y => right-hand helix (inclined to the right going up!)
      const phi = theta + twistRadPerMm * y;
      const u = (((phi * flutesCount) / (Math.PI * 2)) % 1 + 1) % 1;

      let grooveFactor = 0;
      if (u <= 0.22) {
        // Primary land & slight radial relief trailing behind cutting edge at u = 0.22
        const backOff = (0.22 - u) / 0.22;
        grooveFactor = backOff * 0.06;
        tmpCol.copy(u > 0.16 ? edgeCol : toothCol);
      } else if (u <= 0.36) {
        // Steep rake face dropping straight into chip gullet ahead of clockwise tooth (+theta)
        const rakeT = (u - 0.22) / 0.14;
        grooveFactor = rakeT * 0.92 + 0.08 * Math.sin(rakeT * Math.PI);
        tmpCol.copy(edgeCol).lerp(fluteCol, rakeT);
      } else {
        // Smooth concave helical chip gullet sweeping back up to heel of next tooth
        const g = (u - 0.36) / 0.64;
        grooveFactor = 0.06 + 0.94 * Math.cos(g * Math.PI * 0.5);
        tmpCol.copy(fluteCol).lerp(toothCol, g * 0.65);
      }

      const rActual = envR * (1 - fluteDepthRatio * tipBlend * grooveFactor);
      const vIdx = iy * cols + ia;
      positions[vIdx * 3] = Math.cos(theta) * rActual;
      positions[vIdx * 3 + 1] = y;
      positions[vIdx * 3 + 2] = Math.sin(theta) * rActual;

      colors[vIdx * 3] = tmpCol.r;
      colors[vIdx * 3 + 1] = tmpCol.g;
      colors[vIdx * 3 + 2] = tmpCol.b;
    }
  }

  for (let iy = 0; iy < axialSegs; iy++) {
    for (let ia = 0; ia < radialSegs; ia++) {
      const a = iy * cols + ia;
      const b = a + 1;
      const d = (iy + 1) * cols + ia;
      const c = d + 1;
      indices.push(a, d, b);
      indices.push(b, d, c);
    }
  }

  // Bottom end teeth cap matching clockwise cutting edge at u = 0.22
  if (includeEndTeeth) {
    positions[bottomCenterIdx * 3] = 0;
    positions[bottomCenterIdx * 3 + 1] = 0.65;
    positions[bottomCenterIdx * 3 + 2] = 0;
    colors[bottomCenterIdx * 3] = fluteCol.r;
    colors[bottomCenterIdx * 3 + 1] = fluteCol.g;
    colors[bottomCenterIdx * 3 + 2] = fluteCol.b;

    const r0 = Math.max(0.1, radiusAtY(0));
    for (let ia = 0; ia <= radialSegs; ia++) {
      const theta = (ia / radialSegs) * Math.PI * 2;
      const u = (((theta * flutesCount) / (Math.PI * 2)) % 1 + 1) % 1;
      const toothRelief =
        u <= 0.22
          ? 0
          : u <= 0.36
          ? (u - 0.22) / 0.14
          : Math.cos(((u - 0.36) / 0.64) * Math.PI * 0.5);
      const rActual = r0 * (1 - fluteDepthRatio * toothRelief);
      const yDish = u <= 0.22 ? 0.0 : 0.55 * toothRelief;

      const idx = bottomRingStart + ia;
      positions[idx * 3] = Math.cos(theta) * rActual;
      positions[idx * 3 + 1] = yDish;
      positions[idx * 3 + 2] = Math.sin(theta) * rActual;

      tmpCol.copy(u > 0.16 && u <= 0.22 ? edgeCol : u <= 0.22 ? toothCol : fluteCol);
      colors[idx * 3] = tmpCol.r;
      colors[idx * 3 + 1] = tmpCol.g;
      colors[idx * 3 + 2] = tmpCol.b;
    }

    for (let ia = 0; ia < radialSegs; ia++) {
      indices.push(bottomCenterIdx, bottomRingStart + ia, bottomRingStart + ia + 1);
    }
  }

  // Top cap
  const rTop = Math.max(0.1, radiusAtY(height));
  positions[topCenterIdx * 3] = 0;
  positions[topCenterIdx * 3 + 1] = height;
  positions[topCenterIdx * 3 + 2] = 0;
  colors[topCenterIdx * 3] = toothCol.r;
  colors[topCenterIdx * 3 + 1] = toothCol.g;
  colors[topCenterIdx * 3 + 2] = toothCol.b;

  for (let ia = 0; ia <= radialSegs; ia++) {
    const theta = (ia / radialSegs) * Math.PI * 2;
    const idx = topRingStart + ia;
    positions[idx * 3] = Math.cos(theta) * rTop;
    positions[idx * 3 + 1] = height;
    positions[idx * 3 + 2] = Math.sin(theta) * rTop;
    colors[idx * 3] = toothCol.r;
    colors[idx * 3 + 1] = toothCol.g;
    colors[idx * 3 + 2] = toothCol.b;
  }
  for (let ia = 0; ia < radialSegs; ia++) {
    indices.push(topCenterIdx, topRingStart + ia + 1, topRingStart + ia);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export const MillingViewport3D: React.FC<MillingViewport3DProps> = ({
  stock,
  tool,
  params,
  heightMapRef,
  machinedMaskRef,
  dirtyBoundsRef,
  chipsRef,
  profileTick,
  toolPos,
  onToolMove,
  axisZero,
  onZeroAxis,
  keyboardSpeedMmSec,
  metrics,
  showLoupe,
  showAnatomyPins,
  selectedAnatomyId,
  onSelectAnatomy,
  isAutoRunning,
  spindleRunning,
  gcodeSegments,
  showGCodePath = false,
  activeGCodeLine = null,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pinElsRef = useRef<Record<string, HTMLButtonElement | null>>({});

  const [isDraggingTool, setIsDraggingTool] = useState(false);
  const [dragAxisMode, setDragAxisMode] = useState<'xy' | 'z'>('xy');
  const [isOrbiting, setIsOrbiting] = useState(false);
  const [activePreset, setActivePreset] = useState<CameraPreset>('three_quarter');
  const [webglError, setWebglError] = useState<string | null>(null);

  const dragStartRef = useRef<{
    mode: 'xy' | 'z';
    startHitX: number;
    startHitY: number;
    startHitZ: number;
    startTool: ToolPos3D;
  } | null>(null);

  const stateRef = useRef({
    stock,
    tool,
    params,
    toolPos,
    metrics,
    showLoupe,
    showAnatomyPins,
    selectedAnatomyId,
    isAutoRunning,
    spindleRunning,
    onToolMove,
  });
  stateRef.current = {
    stock,
    tool,
    params,
    toolPos,
    metrics,
    showLoupe,
    showAnatomyPins,
    selectedAnatomyId,
    isAutoRunning,
    spindleRunning,
    onToolMove,
  };

  const cameraAnimRef = useRef<{
    active: boolean;
    targetPos: THREE.Vector3;
    targetLookAt: THREE.Vector3;
  }>({
    active: false,
    targetPos: new THREE.Vector3(145, 165, 210),
    targetLookAt: new THREE.Vector3(0, 0, 0),
  });

  const sceneRefs = useRef<{
    camera?: THREE.PerspectiveCamera;
    controls?: OrbitControls;
    renderer?: THREE.WebGLRenderer;
    workpieceMesh?: THREE.Mesh;
    workpieceMat?: THREE.MeshStandardMaterial;
    workpieceCache?: {
      L: number;
      W: number;
      nx: number;
      ny: number;
      cols: number;
      rows: number;
      topVertCount: number;
      wallStartFront: number;
      wallStartRight: number;
      wallStartBack: number;
      wallStartLeft: number;
      bottomStart: number;
      positions: Float32Array;
      normals: Float32Array;
      colors: Float32Array;
      posAttr: THREE.BufferAttribute;
      normAttr: THREE.BufferAttribute;
      colAttr: THREE.BufferAttribute;
      prevH: number;
      prevMatId: string;
    };
    viseGroup?: THREE.Group;
    viseBaseMesh?: THREE.Mesh;
    viseScrewMesh?: THREE.Mesh;
    viseHandleMesh?: THREE.Mesh;
    frontJawMesh?: THREE.Mesh;
    backJawMesh?: THREE.Mesh;
    frontJawSlideMesh?: THREE.Mesh;
    backJawTowerMesh?: THREE.Mesh;
    parallelLeftMesh?: THREE.Mesh;
    parallelRightMesh?: THREE.Mesh;
    yBridgeGroup?: THREE.Group;
    xCarriageGroup?: THREE.Group;
    zHeadGroup?: THREE.Group;
    zColumnRamMesh?: THREE.Mesh;
    spindleBracketMesh?: THREE.Mesh;
    spindleHousingMesh?: THREE.Mesh;
    spindleNoseMesh?: THREE.Mesh;
    spindleSpinGroup?: THREE.Group;
    cutterGroup?: THREE.Group;
    holderMesh?: THREE.Mesh;
    holderCollarMesh?: THREE.Mesh;
    holderMat?: THREE.MeshStandardMaterial;
    shankMat?: THREE.MeshStandardMaterial;
    tipGlowMesh?: THREE.Mesh;
    tipGlowMat?: THREE.MeshBasicMaterial;
    coolantMesh?: THREE.Mesh;
    collisionMarker?: THREE.Group;
    originTriadGroup?: THREE.Group;
    chipsMesh?: THREE.InstancedMesh;
    sparksMesh?: THREE.InstancedMesh;
    gcodePathGroup?: THREE.Group;
    spindleAngle: number;
    chipRotMap: Map<number, Chip3DRot>;
  }>({
    spindleAngle: 0,
    chipRotMap: new Map(),
  });

  const applyCameraPreset = (preset: CameraPreset) => {
    const st = stateRef.current.stock;
    const topY = getStockTopWorldY(st);
    const midY = topY - st.heightZMm * 0.4;
    const span = Math.max(150, st.lengthXMm, st.widthYMm, st.heightZMm * 1.5);
    setActivePreset(preset);

    if (preset === 'three_quarter') {
      cameraAnimRef.current.targetLookAt.set(0, midY, 0);
      cameraAnimRef.current.targetPos.set(span * 1.15, topY + span * 1.05, span * 1.7);
    } else if (preset === 'top') {
      cameraAnimRef.current.targetLookAt.set(0, topY, 0);
      cameraAnimRef.current.targetPos.set(0, topY + span * 1.95, Math.max(52, span * 0.34));
    } else if (preset === 'front_xz') {
      cameraAnimRef.current.targetLookAt.set(0, midY, 0);
      cameraAnimRef.current.targetPos.set(0, topY + Math.max(24, st.heightZMm * 0.25), span * 1.9);
    }
    cameraAnimRef.current.active = true;
  };

  // Rebuild or incrementally update 0.1 mm heightfield prismatic workpiece geometry
  const rebuildWorkpieceGeometry = () => {
    const mesh = sceneRefs.current.workpieceMesh;
    const matRef = sceneRefs.current.workpieceMat;
    if (!mesh || !matRef) return;

    const st = stateRef.current.stock;
    const matSpec = MATERIALS[st.materialId];
    const heightMap = heightMapRef.current;
    const mask = machinedMaskRef.current;
    const dirty = dirtyBoundsRef.current;

    const L = st.lengthXMm;
    const W = st.widthYMm;
    const H = st.heightZMm;
    const nx = Math.min(GRID_NX - 1, Math.floor(L / GRID_STEP_MM));
    const ny = Math.min(GRID_NY - 1, Math.floor(W / GRID_STEP_MM));
    const cols = nx + 1;
    const rows = ny + 1;

    const rawColor = new THREE.Color(matSpec.rawColor);
    const machMid = new THREE.Color(matSpec.machinedMid);
    const machLight = new THREE.Color(matSpec.machinedLight);
    const machDark = new THREE.Color(matSpec.machinedDark);
    const tapTint = new THREE.Color('#38bdf8');
    const tmpCol = new THREE.Color();

    let cache = sceneRefs.current.workpieceCache;
    const needsAlloc = !cache || cache.L !== L || cache.W !== W;

    if (needsAlloc) {
      const topVertCount = cols * rows;
      const wallFrontVerts = cols * 2;
      const wallRightVerts = rows * 2;
      const wallBackVerts = cols * 2;
      const wallLeftVerts = rows * 2;
      const wallVertCount = wallFrontVerts + wallRightVerts + wallBackVerts + wallLeftVerts;
      const bottomVertCount = 4;
      const totalVerts = topVertCount + wallVertCount + bottomVertCount;

      const positions = new Float32Array(totalVerts * 3);
      const normals = new Float32Array(totalVerts * 3);
      const colors = new Float32Array(totalVerts * 3);

      const topTris = ny * nx * 6;
      const wallTris = ((cols - 1) * 2 + (rows - 1) * 2) * 6;
      const indices = new Uint32Array(topTris + wallTris + 6);
      let idxPtr = 0;

      // Top grid X/Z coordinates & triangle indices (allocated ONCE per stock L x W)
      for (let iy = 0; iy <= ny; iy++) {
        const threeZ = W / 2 - iy * GRID_STEP_MM;
        for (let ix = 0; ix <= nx; ix++) {
          const threeX = ix * GRID_STEP_MM - L / 2;
          const vIdx = iy * cols + ix;
          positions[vIdx * 3] = threeX;
          positions[vIdx * 3 + 2] = threeZ;
        }
      }

      for (let iy = 0; iy < ny; iy++) {
        for (let ix = 0; ix < nx; ix++) {
          const a = iy * cols + ix;
          const b = a + 1;
          const d = (iy + 1) * cols + ix;
          const c = d + 1;
          indices[idxPtr++] = a;
          indices[idxPtr++] = b;
          indices[idxPtr++] = d;
          indices[idxPtr++] = b;
          indices[idxPtr++] = c;
          indices[idxPtr++] = d;
        }
      }

      const wallStartFront = topVertCount;
      const wallStartRight = wallStartFront + wallFrontVerts;
      const wallStartBack = wallStartRight + wallRightVerts;
      const wallStartLeft = wallStartBack + wallBackVerts;
      const bottomStart = wallStartLeft + wallLeftVerts;

      const initSideStrip = (
        startVert: number,
        sampleCount: number,
        normX: number,
        normZ: number,
        getXZ: (s: number) => [number, number]
      ) => {
        for (let s = 0; s < sampleCount; s++) {
          const [x, z] = getXZ(s);
          const tv = startVert + s * 2;
          const bv = tv + 1;
          positions[tv * 3] = x;
          positions[tv * 3 + 2] = z;
          positions[bv * 3] = x;
          positions[bv * 3 + 2] = z;
          normals[tv * 3] = normX;
          normals[tv * 3 + 1] = 0;
          normals[tv * 3 + 2] = normZ;
          normals[bv * 3] = normX;
          normals[bv * 3 + 1] = 0;
          normals[bv * 3 + 2] = normZ;
        }
        for (let s = 0; s < sampleCount - 1; s++) {
          const t0 = startVert + s * 2;
          const b0 = t0 + 1;
          const t1 = t0 + 2;
          const b1 = t0 + 3;
          indices[idxPtr++] = t0;
          indices[idxPtr++] = b0;
          indices[idxPtr++] = t1;
          indices[idxPtr++] = b0;
          indices[idxPtr++] = b1;
          indices[idxPtr++] = t1;
        }
      };

      initSideStrip(wallStartFront, cols, 0, 1, (s) => [s * GRID_STEP_MM - L / 2, W / 2]);
      initSideStrip(wallStartRight, rows, 1, 0, (s) => [L / 2, W / 2 - s * GRID_STEP_MM]);
      initSideStrip(wallStartBack, cols, 0, -1, (s) => [(nx - s) * GRID_STEP_MM - L / 2, -W / 2]);
      initSideStrip(wallStartLeft, rows, -1, 0, (s) => [-L / 2, W / 2 - (ny - s) * GRID_STEP_MM]);

      const bCorners = [
        [-L / 2, W / 2],
        [L / 2, W / 2],
        [L / 2, -W / 2],
        [-L / 2, -W / 2],
      ];
      for (let i = 0; i < 4; i++) {
        const bv = bottomStart + i;
        positions[bv * 3] = bCorners[i][0];
        positions[bv * 3 + 2] = bCorners[i][1];
        normals[bv * 3] = 0;
        normals[bv * 3 + 1] = -1;
        normals[bv * 3 + 2] = 0;
      }
      indices[idxPtr++] = bottomStart;
      indices[idxPtr++] = bottomStart + 3;
      indices[idxPtr++] = bottomStart + 1;
      indices[idxPtr++] = bottomStart + 1;
      indices[idxPtr++] = bottomStart + 3;
      indices[idxPtr++] = bottomStart + 2;

      const posAttr = new THREE.BufferAttribute(positions, 3);
      const normAttr = new THREE.BufferAttribute(normals, 3);
      const colAttr = new THREE.BufferAttribute(colors, 3);
      posAttr.setUsage(THREE.DynamicDrawUsage);
      normAttr.setUsage(THREE.DynamicDrawUsage);
      colAttr.setUsage(THREE.DynamicDrawUsage);

      const oldGeo = mesh.geometry;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', posAttr);
      geo.setAttribute('normal', normAttr);
      geo.setAttribute('color', colAttr);
      geo.setIndex(new THREE.BufferAttribute(indices, 1));
      mesh.geometry = geo;
      oldGeo?.dispose();

      cache = {
        L,
        W,
        nx,
        ny,
        cols,
        rows,
        topVertCount,
        wallStartFront,
        wallStartRight,
        wallStartBack,
        wallStartLeft,
        bottomStart,
        positions,
        normals,
        colors,
        posAttr,
        normAttr,
        colAttr,
        prevH: -1,
        prevMatId: '',
      };
      sceneRefs.current.workpieceCache = cache;
    }

    if (!cache) return;

    const doFull =
      needsAlloc ||
      dirty.fullRebuild ||
      cache.prevH !== H ||
      cache.prevMatId !== st.materialId;
    const doPartial =
      !doFull && dirty.ixMax >= dirty.ixMin && dirty.iyMax >= dirty.iyMin;

    if (doFull || doPartial) {
      const ixStart = doFull ? 0 : Math.max(0, dirty.ixMin - 2);
      const ixEnd = doFull ? nx : Math.min(nx, dirty.ixMax + 2);
      const iyStart = doFull ? 0 : Math.max(0, dirty.iyMin - 2);
      const iyEnd = doFull ? ny : Math.min(ny, dirty.iyMax + 2);
      const twoStep = 2 * GRID_STEP_MM;

      for (let iy = iyStart; iy <= iyEnd; iy++) {
        const rowBase = iy * GRID_NX;
        const prevRowBase = iy > 0 ? (iy - 1) * GRID_NX : rowBase;
        const nextRowBase = iy < ny ? (iy + 1) * GRID_NX : rowBase;

        for (let ix = ixStart; ix <= ixEnd; ix++) {
          const idx = rowBase + ix;
          const rawZ = heightMap[idx];
          const zH = rawZ < -H ? -H : rawZ > 0 ? 0 : rawZ;
          const m = mask[idx];

          const vIdx = iy * cols + ix;
          const v3 = vIdx * 3;
          cache.positions[v3 + 1] = zH;

          const zL = ix > 0 ? Math.max(-H, heightMap[rowBase + ix - 1]) : zH;
          const zR = ix < nx ? Math.max(-H, heightMap[rowBase + ix + 1]) : zH;
          const zF = iy > 0 ? Math.max(-H, heightMap[prevRowBase + ix]) : zH;
          const zB = iy < ny ? Math.max(-H, heightMap[nextRowBase + ix]) : zH;

          // Analytical finite-difference normal (razor-smooth curved pockets, zero computeVertexNormals cost)
          const nxN = zL - zR;
          const nyN = twoStep;
          const nzN = zB - zF;
          const invLen = 1 / Math.sqrt(nxN * nxN + nyN * nyN + nzN * nzN);
          cache.normals[v3] = nxN * invLen;
          cache.normals[v3 + 1] = nyN * invLen;
          cache.normals[v3 + 2] = nzN * invLen;

          const localSlope = Math.max(
            Math.abs(zH - zL),
            Math.abs(zH - zR),
            Math.abs(zH - zF),
            Math.abs(zH - zB)
          );

          if (m === 0) {
            tmpCol.copy(rawColor);
          } else if (m === 3) {
            const ringBand = Math.abs(Math.sin(zH * 4.2)) * 0.45;
            tmpCol.copy(machDark).lerp(tapTint, 0.22 + ringBand * 0.45);
          } else if (m === 2) {
            tmpCol.copy(localSlope > 0.14 ? machDark : machMid);
          } else {
            if (localSlope > 0.18) {
              tmpCol.copy(machMid).lerp(machDark, 0.34);
            } else {
              tmpCol.copy(machMid).lerp(machLight, 0.48);
            }
          }

          cache.colors[v3] = tmpCol.r;
          cache.colors[v3 + 1] = tmpCol.g;
          cache.colors[v3 + 2] = tmpCol.b;
        }
      }

      // Update top edges of exterior side walls when trimmed from above (exterior sides remain rawColor)
      const updateWallTop = (
        startVert: number,
        sampleCount: number,
        sMin: number,
        sMax: number,
        getGridIdx: (s: number) => number
      ) => {
        const a = Math.max(0, sMin);
        const b = Math.min(sampleCount - 1, sMax);
        for (let s = a; s <= b; s++) {
          const gIdx = getGridIdx(s);
          const topY = Math.max(-H, Math.min(0, heightMap[gIdx]));
          const tv3 = (startVert + s * 2) * 3;
          cache.positions[tv3 + 1] = topY;
          cache.colors[tv3] = rawColor.r;
          cache.colors[tv3 + 1] = rawColor.g;
          cache.colors[tv3 + 2] = rawColor.b;
        }
      };

      if (doFull || iyStart === 0) {
        updateWallTop(cache.wallStartFront, cols, ixStart, ixEnd, (s) => gridIndex(s, 0));
      }
      if (doFull || ixEnd === nx) {
        updateWallTop(cache.wallStartRight, rows, iyStart, iyEnd, (s) => gridIndex(nx, s));
      }
      if (doFull || iyEnd === ny) {
        updateWallTop(cache.wallStartBack, cols, nx - ixEnd, nx - ixStart, (s) => gridIndex(nx - s, ny));
      }
      if (doFull || ixStart === 0) {
        updateWallTop(cache.wallStartLeft, rows, ny - iyEnd, ny - iyStart, (s) => gridIndex(0, ny - s));
      }

      if (doFull) {
        const wallBottomStart = cache.wallStartFront;
        for (let v = wallBottomStart; v < cache.bottomStart; v += 2) {
          const bv3 = (v + 1) * 3;
          cache.positions[bv3 + 1] = -H;
          cache.colors[bv3] = rawColor.r * 0.85;
          cache.colors[bv3 + 1] = rawColor.g * 0.85;
          cache.colors[bv3 + 2] = rawColor.b * 0.85;
        }
        for (let i = 0; i < 4; i++) {
          const bv3 = (cache.bottomStart + i) * 3;
          cache.positions[bv3 + 1] = -H;
          cache.colors[bv3] = rawColor.r * 0.7;
          cache.colors[bv3 + 1] = rawColor.g * 0.7;
          cache.colors[bv3 + 2] = rawColor.b * 0.7;
        }
        cache.posAttr.clearUpdateRanges();
        cache.normAttr.clearUpdateRanges();
        cache.colAttr.clearUpdateRanges();
      } else {
        const topStartFloat = iyStart * cols * 3;
        const topCountFloat = (iyEnd - iyStart + 1) * cols * 3;
        cache.posAttr.clearUpdateRanges();
        cache.normAttr.clearUpdateRanges();
        cache.colAttr.clearUpdateRanges();
        cache.posAttr.addUpdateRange(topStartFloat, topCountFloat);
        cache.normAttr.addUpdateRange(topStartFloat, topCountFloat);
        cache.colAttr.addUpdateRange(topStartFloat, topCountFloat);
        if (iyStart === 0 || iyEnd === ny || ixStart === 0 || ixEnd === nx) {
          const wallFloatStart = cache.topVertCount * 3;
          const wallFloatCount = (cache.bottomStart - cache.topVertCount) * 3;
          cache.posAttr.addUpdateRange(wallFloatStart, wallFloatCount);
        }
      }

      cache.posAttr.needsUpdate = true;
      cache.normAttr.needsUpdate = true;
      cache.colAttr.needsUpdate = true;
      cache.prevH = H;
      cache.prevMatId = st.materialId;

      dirty.fullRebuild = false;
      dirty.ixMin = Infinity;
      dirty.ixMax = -Infinity;
      dirty.iyMin = Infinity;
      dirty.iyMax = -Infinity;
    }

    matRef.metalness =
      st.materialId === 'alu_2017' ? 0.88 : st.materialId === 'brass_cu' ? 0.85 : 0.76;
    matRef.roughness = st.materialId === 'alu_2017' ? 0.24 : 0.3;

    // Position workpiece & parallels while vise jaws stay fixed around Y=0..W and height JAW_TOP_Y
    const stockBottomY = JAW_TOP_Y - st.viseClampingHeightMm;
    const stockTopY = stockBottomY + H;
    const parallelH = Math.max(2, stockBottomY - VISE_SLIDE_TOP_Y);

    mesh.position.y = stockTopY;

    const viseBase = sceneRefs.current.viseBaseMesh;
    const viseScrew = sceneRefs.current.viseScrewMesh;
    const viseHandle = sceneRefs.current.viseHandleMesh;
    const frontJaw = sceneRefs.current.frontJawMesh;
    const backJaw = sceneRefs.current.backJawMesh;
    const frontSlide = sceneRefs.current.frontJawSlideMesh;
    const backTower = sceneRefs.current.backJawTowerMesh;
    const parallelL = sceneRefs.current.parallelLeftMesh;
    const parallelR = sceneRefs.current.parallelRightMesh;
    const triad = sceneRefs.current.originTriadGroup;

    const jawSpanX = Math.max(156, L + 28);
    const jawScaleX = jawSpanX / 156;

    if (viseBase) {
      const baseScaleX = Math.max(1, (L + 40) / 168);
      const baseScaleZ = Math.max(1, (W + 84) / 152);
      viseBase.scale.set(baseScaleX, 1, baseScaleZ);
    }
    if (frontJaw && backJaw) {
      frontJaw.scale.set(jawScaleX, 1, 1);
      backJaw.scale.set(jawScaleX, 1, 1);
      frontJaw.position.set(0, VISE_SLIDE_TOP_Y + JAW_H / 2, W / 2 + 8);
      backJaw.position.set(0, VISE_SLIDE_TOP_Y + JAW_H / 2, -W / 2 - 8);
    }
    if (frontSlide && backTower) {
      frontSlide.scale.set(jawScaleX, 1, 1);
      backTower.scale.set(jawScaleX, 1, 1);
      frontSlide.position.set(0, VISE_SLIDE_TOP_Y + 12, W / 2 + 24);
      backTower.position.set(0, VISE_SLIDE_TOP_Y + 14, -W / 2 - 24);
    }
    if (viseScrew && viseHandle) {
      viseScrew.position.set(0, VISE_SLIDE_TOP_Y + 10, W / 2 + 40);
      viseHandle.position.set(0, VISE_SLIDE_TOP_Y + 10, W / 2 + 52);
    }

    if (parallelL && parallelR) {
      const parScaleX = Math.max(40, L - 6) / 140;
      parallelL.scale.set(parScaleX, parallelH / 16, 1);
      parallelR.scale.set(parScaleX, parallelH / 16, 1);
      parallelL.position.set(0, VISE_SLIDE_TOP_Y + parallelH / 2, W / 2 - 6);
      parallelR.position.set(0, VISE_SLIDE_TOP_Y + parallelH / 2, -W / 2 + 6);
    }

    if (triad) {
      triad.position.set(-L / 2, stockTopY + 0.3, W / 2);
    }
  };

  // Rebuild 144-segment 3D right-hand helical-fluted cutting tool + shank + stickout
  const rebuildToolGeometry = () => {
    const cutterGroup = sceneRefs.current.cutterGroup;
    if (!cutterGroup) return;

    while (cutterGroup.children.length > 0) {
      const child = cutterGroup.children[0];
      cutterGroup.remove(child);
      if (child instanceof THREE.Mesh) {
        child.geometry?.dispose();
        if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
        else child.material?.dispose();
      } else {
        child.traverse((sub) => {
          if (sub instanceof THREE.Mesh) {
            sub.geometry?.dispose();
            if (Array.isArray(sub.material)) sub.material.forEach((m) => m.dispose());
            else sub.material?.dispose();
          }
        });
      }
    }

    const tl = stateRef.current.tool;
    const spec = MILLING_TOOLS[tl.categoryId];
    const r = tl.diameterMm / 2;
    const fluteLen = Math.max(6, tl.fluteLengthMm);
    const stickout = Math.max(fluteLen + 2, tl.toolStickoutMm);
    const shankR = Math.max(r, spec.shankDiameterMm / 2);

    const toothColorHex =
      tl.coating === 'carbide_tialn'
        ? '#7b63a8'
        : tl.coating === 'carbide_tin'
        ? '#eab308'
        : '#d4dce6';
    const fluteColorHex = tl.coating === 'hss' ? '#526071' : '#262d3d';

    const flutedMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      metalness: 0.82,
      roughness: tl.coating === 'carbide_tialn' ? 0.24 : 0.18,
    });
    const bodyDarkMat = new THREE.MeshStandardMaterial({
      color: '#1e293b',
      metalness: 0.72,
      roughness: 0.36,
    });
    const insertToothMat = new THREE.MeshStandardMaterial({
      color: toothColorHex,
      metalness: 0.82,
      roughness: 0.2,
    });
    const shankMat = new THREE.MeshStandardMaterial({
      color: '#94a3b8',
      metalness: 0.88,
      roughness: 0.18,
    });
    sceneRefs.current.shankMat = shankMat;

    if (tl.categoryId === 'fraise_surfacer') {
      const hubH = fluteLen + 4;
      const hubGeo = new THREE.CylinderGeometry(r * 0.95, r * 0.91, hubH, 144);
      const hub = new THREE.Mesh(hubGeo, bodyDarkMat);
      hub.position.y = hubH / 2 + 1.5;
      hub.castShadow = true;
      cutterGroup.add(hub);

      const bottomCap = new THREE.Mesh(
        new THREE.CylinderGeometry(r * 0.76, r * 0.91, 1.5, 144),
        shankMat
      );
      bottomCap.position.y = 0.75;
      cutterGroup.add(bottomCap);

      const nTeeth = tl.flutesCount;
      for (let i = 0; i < nTeeth; i++) {
        const a = (i / nTeeth) * Math.PI * 2;
        const toothPocket = new THREE.Group();
        toothPocket.rotation.y = -a;

        const gullet = new THREE.Mesh(new THREE.BoxGeometry(4.2, Math.min(8.5, hubH * 0.68), 3.8), bodyDarkMat);
        gullet.position.set(r - 1.5, 4.6, 1.6);
        gullet.rotation.x = 0.32;
        toothPocket.add(gullet);

        const insertShape = new THREE.Shape();
        insertShape.moveTo(-2.2, 0);
        insertShape.lineTo(2.0, 0);
        insertShape.lineTo(2.4, 5.2);
        insertShape.lineTo(-1.8, 5.2);
        insertShape.closePath();
        const insertGeo = new THREE.ExtrudeGeometry(insertShape, {
          depth: 1.6,
          bevelEnabled: true,
          bevelThickness: 0.2,
          bevelSize: 0.2,
          bevelSegments: 3,
        });
        const insertMesh = new THREE.Mesh(insertGeo, insertToothMat);
        insertMesh.position.set(r - 2.3, 0, -0.8);
        if (tl.tipAngleDeg <= 50) {
          insertMesh.rotation.z = 0.34;
        }
        insertMesh.castShadow = true;
        toothPocket.add(insertMesh);

        const screw = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 1.8, 36), shankMat);
        screw.rotation.x = Math.PI / 2;
        screw.position.set(r - 1.9, 2.7, 0);
        toothPocket.add(screw);

        cutterGroup.add(toothPocket);
      }

      const arborStart = hubH + 1.5;
      const arborLen = Math.max(2, stickout + 2 - arborStart);
      const arborMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(shankR * 0.65, shankR * 0.65, arborLen, 144),
        shankMat
      );
      arborMesh.position.y = arborStart + arborLen / 2;
      cutterGroup.add(arborMesh);
    } else {
      let fluteGeo: THREE.BufferGeometry;
      if (tl.categoryId === 'fraise_hemispherique') {
        fluteGeo = buildHelicalFlutedGeometry({
          height: fluteLen,
          maxRadius: r,
          flutesCount: tl.flutesCount,
          helixAngleDeg: 30,
          fluteDepthRatio: 0.28,
          radiusAtY: (y) => (y < r ? Math.sqrt(Math.max(0.01, r * r - (r - y) * (r - y))) : r),
          toothColorHex,
          fluteColorHex,
          radialSegs: 144,
          axialSegs: 72,
        });
      } else if (tl.categoryId === 'fraise_chanfrein') {
        const coneH = r;
        fluteGeo = buildHelicalFlutedGeometry({
          height: fluteLen,
          maxRadius: r,
          flutesCount: tl.flutesCount,
          helixAngleDeg: 24,
          fluteDepthRatio: 0.26,
          radiusAtY: (y) => (y < coneH ? (y / coneH) * r : r),
          toothColorHex,
          fluteColorHex,
          radialSegs: 144,
          axialSegs: 64,
        });
      } else if (tl.categoryId === 'foret_helicoidal') {
        const halfRad = ((tl.tipAngleDeg || 118) / 2) * (Math.PI / 180);
        const coneH = r / Math.tan(halfRad);
        fluteGeo = buildHelicalFlutedGeometry({
          height: fluteLen,
          maxRadius: r,
          flutesCount: 2,
          helixAngleDeg: 32,
          fluteDepthRatio: 0.38,
          radiusAtY: (y) => (y < coneH ? (y / coneH) * r : r),
          toothColorHex,
          fluteColorHex,
          radialSegs: 144,
          axialSegs: 84,
        });
      } else if (tl.categoryId === 'taraud_machine') {
        const pitch = tl.threadPitchMm || 1.5;
        const leadH = Math.max(2.0, pitch * 1.5);
        fluteGeo = buildHelicalFlutedGeometry({
          height: fluteLen,
          maxRadius: r,
          flutesCount: tl.flutesCount,
          helixAngleDeg: 18,
          fluteDepthRatio: 0.32,
          radiusAtY: (y) => {
            const baseTaper = y < leadH ? 0.68 + 0.32 * (y / leadH) : 1.0;
            const phase = (y / pitch) % 1;
            const threadTooth = 1 - 0.16 * (1 - Math.abs(phase * 2 - 1));
            return r * baseTaper * threadTooth;
          },
          toothColorHex,
          fluteColorHex,
          radialSegs: 144,
          axialSegs: 96,
        });
      } else {
        fluteGeo = buildHelicalFlutedGeometry({
          height: fluteLen,
          maxRadius: r,
          flutesCount: tl.flutesCount,
          helixAngleDeg: 34,
          fluteDepthRatio: 0.3,
          radiusAtY: () => r,
          toothColorHex,
          fluteColorHex,
          includeEndTeeth: true,
          radialSegs: 144,
          axialSegs: 72,
        });
      }

      const fluteMesh = new THREE.Mesh(fluteGeo, flutedMat);
      fluteMesh.castShadow = true;
      cutterGroup.add(fluteMesh);

      // Smooth cylindrical shank extending from end of flutes up into ER32 collet
      const shankSpan = Math.max(2, stickout + 2 - fluteLen);
      if (Math.abs(shankR - r) > 0.15 && shankSpan > 4) {
        const taperMesh = new THREE.Mesh(
          new THREE.CylinderGeometry(shankR, r, 3.5, 144),
          shankMat
        );
        taperMesh.position.y = fluteLen + 1.75;
        cutterGroup.add(taperMesh);

        const straightLen = shankSpan - 3.5;
        const straightMesh = new THREE.Mesh(
          new THREE.CylinderGeometry(shankR, shankR, straightLen, 144),
          shankMat
        );
        straightMesh.position.y = fluteLen + 3.5 + straightLen / 2;
        straightMesh.castShadow = true;
        cutterGroup.add(straightMesh);
      } else {
        const shankMesh = new THREE.Mesh(
          new THREE.CylinderGeometry(shankR, r, shankSpan, 144),
          shankMat
        );
        shankMesh.position.y = fluteLen + shankSpan / 2;
        shankMesh.castShadow = true;
        cutterGroup.add(shankMesh);
      }
    }

    // Align ER32 collet holder, spindle head, console bracket & Z-ram cleanly without overlap
    if (sceneRefs.current.holderMesh) {
      sceneRefs.current.holderMesh.position.y = stickout + 11;
    }
    if (sceneRefs.current.holderCollarMesh) {
      sceneRefs.current.holderCollarMesh.position.y = stickout + 3.5;
    }
    if (sceneRefs.current.spindleNoseMesh) {
      sceneRefs.current.spindleNoseMesh.position.y = stickout + 26;
    }
    if (sceneRefs.current.spindleHousingMesh) {
      sceneRefs.current.spindleHousingMesh.position.y = stickout + 49;
    }
    if (sceneRefs.current.spindleBracketMesh) {
      sceneRefs.current.spindleBracketMesh.position.y = stickout + 49;
    }
    if (sceneRefs.current.zColumnRamMesh) {
      sceneRefs.current.zColumnRamMesh.position.y = stickout + 262;
    }
  };

  // Initialize Three.js scene once on mount
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const width = Math.max(320, host.clientWidth);
    const height = Math.max(320, host.clientHeight);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError('WebGL indisponible dans ce navigateur.');
      return;
    }

    const gl = renderer.getContext();
    const isSoftwareGl = detectSoftwareWebGL(gl);

    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0b111b');
    scene.fog = new THREE.Fog('#0b111b', 800, 2100);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(38, width / height, 1, 2800);
    const initTopY = getStockTopWorldY(stateRef.current.stock);
    camera.position.set(190, initTopY + 185, 290);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, initTopY - 14, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.enableZoom = true;
    controls.zoomSpeed = 1.05;
    controls.enableRotate = true;
    controls.rotateSpeed = 0.8;
    controls.enablePan = true;
    controls.panSpeed = 0.85;
    controls.minDistance = 48;
    controls.maxDistance = 1250;
    controls.maxPolarAngle = Math.PI * 0.53;
    controls.minPolarAngle = 0.08;
    controls.mouseButtons = {
      LEFT: null as unknown as THREE.MOUSE,
      MIDDLE: THREE.MOUSE.PAN,
      RIGHT: THREE.MOUSE.ROTATE,
    };

    const handleControlStart = () => {
      cameraAnimRef.current.active = false;
      setIsOrbiting(true);
    };
    const handleControlEnd = () => {
      setIsOrbiting(false);
    };
    controls.addEventListener('start', handleControlStart);
    controls.addEventListener('end', handleControlEnd);

    const hemiLight = new THREE.HemisphereLight('#c7d9f2', '#172030', 0.95);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#fff6ea', 2.4);
    keyLight.position.set(220, 480, 290);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 60;
      keyLight.shadow.camera.far = 1150;
      keyLight.shadow.camera.left = -300;
      keyLight.shadow.camera.right = 300;
      keyLight.shadow.camera.top = 300;
      keyLight.shadow.camera.bottom = -300;
      keyLight.shadow.bias = -0.0005;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#7dd3fc', 0.9);
    rimLight.position.set(-220, 240, -260);
    scene.add(rimLight);

    const floorY = -124;
    const floorMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(2400, 2400),
      new THREE.MeshStandardMaterial({ color: '#0d1522', roughness: 0.88, metalness: 0.08 })
    );
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.set(0, floorY, 0);
    floorMesh.receiveShadow = true;
    scene.add(floorMesh);

    const gridHelper = new THREE.GridHelper(1100, 44, 0x2a3b52, 0x162233);
    gridHelper.position.set(0, floorY + 0.4, 0);
    scene.add(gridHelper);

    const castIronMat = new THREE.MeshStandardMaterial({
      color: '#1e293b',
      roughness: 0.62,
      metalness: 0.42,
    });
    const steelGroundMat = new THREE.MeshStandardMaterial({
      color: '#94a3b8',
      roughness: 0.24,
      metalness: 0.86,
    });
    const darkSteelMat = new THREE.MeshStandardMaterial({
      color: '#334155',
      roughness: 0.42,
      metalness: 0.72,
    });

    // --- 1. MILLING MACHINE BASE, Y-RAILS & T-SLOT TABLE (400 x 350 x 300 travel) ---
    const baseGroup = new THREE.Group();
    const machineBase = new THREE.Mesh(new THREE.BoxGeometry(560, 36, 520), castIronMat);
    machineBase.position.set(0, -104, -40);
    machineBase.castShadow = true;
    machineBase.receiveShadow = true;
    baseGroup.add(machineBase);

    const chipTray = new THREE.Mesh(
      new THREE.BoxGeometry(584, 10, 544),
      new THREE.MeshStandardMaterial({ color: '#0a101b', roughness: 0.7, metalness: 0.35 })
    );
    chipTray.position.set(0, -83, -40);
    chipTray.receiveShadow = true;
    baseGroup.add(chipTray);

    const leftYRail = new THREE.Mesh(new THREE.BoxGeometry(16, 14, 480), steelGroundMat);
    leftYRail.position.set(-255, -74, -50);
    baseGroup.add(leftYRail);

    const rightYRail = new THREE.Mesh(new THREE.BoxGeometry(16, 14, 480), steelGroundMat);
    rightYRail.position.set(255, -74, -50);
    baseGroup.add(rightYRail);

    const tableMesh = new THREE.Mesh(new THREE.BoxGeometry(440, 18, 360), steelGroundMat);
    tableMesh.position.set(0, TABLE_TOP_Y - 9, 0);
    tableMesh.receiveShadow = true;
    tableMesh.castShadow = true;
    baseGroup.add(tableMesh);

    for (let ts = -3; ts <= 3; ts++) {
      const tSlot = new THREE.Mesh(new THREE.BoxGeometry(440.4, 2.6, 5), darkSteelMat);
      tSlot.position.set(0, TABLE_TOP_Y - 0.8, ts * 46);
      baseGroup.add(tSlot);
    }
    scene.add(baseGroup);

    // --- 2. PRECISION VISE & PARALLELS ---
    const viseGroup = new THREE.Group();
    const viseBase = new THREE.Mesh(new THREE.BoxGeometry(168, VISE_BASE_H, 152), darkSteelMat);
    viseBase.position.set(0, TABLE_TOP_Y + VISE_BASE_H / 2, 0);
    viseBase.castShadow = true;
    viseBase.receiveShadow = true;
    viseGroup.add(viseBase);

    const parallelMat = new THREE.MeshStandardMaterial({
      color: '#cbd5e1',
      roughness: 0.18,
      metalness: 0.92,
    });
    const parallelLeftMesh = new THREE.Mesh(new THREE.BoxGeometry(140, 16, 5), parallelMat);
    parallelLeftMesh.castShadow = true;
    parallelLeftMesh.receiveShadow = true;
    const parallelRightMesh = new THREE.Mesh(new THREE.BoxGeometry(140, 16, 5), parallelMat);
    parallelRightMesh.castShadow = true;
    parallelRightMesh.receiveShadow = true;
    viseGroup.add(parallelLeftMesh, parallelRightMesh);

    const jawMat = new THREE.MeshStandardMaterial({
      color: '#475569',
      roughness: 0.32,
      metalness: 0.8,
    });
    const frontJawMesh = new THREE.Mesh(new THREE.BoxGeometry(156, JAW_H, 16), jawMat);
    frontJawMesh.castShadow = true;
    frontJawMesh.receiveShadow = true;
    const backJawMesh = new THREE.Mesh(new THREE.BoxGeometry(156, JAW_H, 16), jawMat);
    backJawMesh.castShadow = true;
    backJawMesh.receiveShadow = true;
    viseGroup.add(frontJawMesh, backJawMesh);

    const frontJawSlideMesh = new THREE.Mesh(new THREE.BoxGeometry(156, 24, 18), castIronMat);
    frontJawSlideMesh.castShadow = true;
    const backJawTowerMesh = new THREE.Mesh(new THREE.BoxGeometry(156, 28, 18), castIronMat);
    backJawTowerMesh.castShadow = true;
    viseGroup.add(frontJawSlideMesh, backJawTowerMesh);

    const viseScrew = new THREE.Mesh(new THREE.CylinderGeometry(5.5, 5.5, 32, 48), steelGroundMat);
    viseScrew.rotation.x = Math.PI / 2;
    viseScrew.position.set(0, VISE_SLIDE_TOP_Y + 10, 76);
    viseGroup.add(viseScrew);

    const viseHandle = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 2.8, 44, 36), steelGroundMat);
    viseHandle.rotation.z = Math.PI / 2;
    viseHandle.position.set(0, VISE_SLIDE_TOP_Y + 10, 88);
    viseGroup.add(viseHandle);

    scene.add(viseGroup);
    sceneRefs.current.viseGroup = viseGroup;
    sceneRefs.current.viseBaseMesh = viseBase;
    sceneRefs.current.viseScrewMesh = viseScrew;
    sceneRefs.current.viseHandleMesh = viseHandle;
    sceneRefs.current.frontJawMesh = frontJawMesh;
    sceneRefs.current.backJawMesh = backJawMesh;
    sceneRefs.current.frontJawSlideMesh = frontJawSlideMesh;
    sceneRefs.current.backJawTowerMesh = backJawTowerMesh;
    sceneRefs.current.parallelLeftMesh = parallelLeftMesh;
    sceneRefs.current.parallelRightMesh = parallelRightMesh;

    // --- 3. LIVE DEFORMABLE WORKPIECE ---
    const workpieceMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      metalness: 0.78,
      roughness: 0.28,
    });
    const workpieceMesh = new THREE.Mesh(new THREE.BufferGeometry(), workpieceMat);
    workpieceMesh.castShadow = true;
    workpieceMesh.receiveShadow = true;
    scene.add(workpieceMesh);
    sceneRefs.current.workpieceMesh = workpieceMesh;
    sceneRefs.current.workpieceMat = workpieceMat;

    // --- 4. G54 ORIGIN TRIAD (X right, Y back, Z up) ---
    const originTriadGroup = new THREE.Group();
    const makeAxisArrow = (dir: THREE.Vector3, colorHex: string) => {
      const g = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({ color: colorHex });
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.65, 18, 24), mat);
      const cone = new THREE.Mesh(new THREE.ConeGeometry(1.8, 5, 24), mat);
      cone.position.y = 11.5;
      shaft.position.y = 9;
      g.add(shaft, cone);
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      g.quaternion.copy(q);
      return g;
    };
    originTriadGroup.add(makeAxisArrow(new THREE.Vector3(1, 0, 0), '#f43f5e'));
    originTriadGroup.add(makeAxisArrow(new THREE.Vector3(0, 0, -1), '#10b981'));
    originTriadGroup.add(makeAxisArrow(new THREE.Vector3(0, 1, 0), '#38bdf8'));
    scene.add(originTriadGroup);
    sceneRefs.current.originTriadGroup = originTriadGroup;

    // --- 5. Y-AXIS GANTRY BRIDGE + X-AXIS CARRIAGE + Z-AXIS VERTICAL SPINDLE ---
    // Offset gantry beam/saddle/ram cleanly behind spindle centerline (z = 0) and high above Z=300 mm travel
    const yBridgeGroup = new THREE.Group();

    const leftCol = new THREE.Mesh(new THREE.BoxGeometry(24, 534, 42), castIronMat);
    leftCol.position.set(-255, 200, -72);
    leftCol.castShadow = true;
    yBridgeGroup.add(leftCol);

    const rightCol = new THREE.Mesh(new THREE.BoxGeometry(24, 534, 42), castIronMat);
    rightCol.position.set(255, 200, -72);
    rightCol.castShadow = true;
    yBridgeGroup.add(rightCol);

    const xBeam = new THREE.Mesh(new THREE.BoxGeometry(534, 34, 30), castIronMat);
    xBeam.position.set(0, 440, -72);
    xBeam.castShadow = true;
    yBridgeGroup.add(xBeam);

    const xRailTop = new THREE.Mesh(new THREE.BoxGeometry(490, 6, 8), steelGroundMat);
    xRailTop.position.set(0, 451, -54);
    yBridgeGroup.add(xRailTop);
    const xRailBot = new THREE.Mesh(new THREE.BoxGeometry(490, 6, 8), steelGroundMat);
    xRailBot.position.set(0, 429, -54);
    yBridgeGroup.add(xRailBot);

    const xCarriageGroup = new THREE.Group();
    const xSaddle = new THREE.Mesh(new THREE.BoxGeometry(58, 56, 12), darkSteelMat);
    xSaddle.position.set(0, 440, -48);
    xSaddle.castShadow = true;
    xCarriageGroup.add(xSaddle);

    const zGuideGibL = new THREE.Mesh(new THREE.BoxGeometry(10, 56, 18), darkSteelMat);
    zGuideGibL.position.set(-23.5, 440, -35);
    zGuideGibL.castShadow = true;
    xCarriageGroup.add(zGuideGibL);

    const zGuideGibR = new THREE.Mesh(new THREE.BoxGeometry(10, 56, 18), darkSteelMat);
    zGuideGibR.position.set(23.5, 440, -35);
    zGuideGibR.castShadow = true;
    xCarriageGroup.add(zGuideGibR);

    const zHeadGroup = new THREE.Group();
    const zColumnRamMesh = new THREE.Mesh(new THREE.BoxGeometry(36, 460, 16), steelGroundMat);
    zColumnRamMesh.position.set(0, 300, -35);
    zColumnRamMesh.castShadow = true;
    zHeadGroup.add(zColumnRamMesh);

    const spindleBracketMesh = new THREE.Mesh(new THREE.BoxGeometry(34, 34, 32), castIronMat);
    spindleBracketMesh.position.set(0, 87, -18);
    spindleBracketMesh.castShadow = true;
    zHeadGroup.add(spindleBracketMesh);

    const spindleHousingMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(20, 22, 36, 144),
      castIronMat
    );
    spindleHousingMesh.position.set(0, 87, 0);
    spindleHousingMesh.castShadow = true;
    zHeadGroup.add(spindleHousingMesh);

    const spindleNoseMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(16, 15, 10, 144),
      steelGroundMat
    );
    spindleNoseMesh.position.set(0, 64, 0);
    zHeadGroup.add(spindleNoseMesh);

    const spindleSpinGroup = new THREE.Group();

    const holderMat = new THREE.MeshStandardMaterial({
      color: '#334155',
      roughness: 0.34,
      metalness: 0.78,
    });
    const holderMesh = new THREE.Mesh(new THREE.CylinderGeometry(16, 14, 22, 144), holderMat);
    holderMesh.position.set(0, 49, 0);
    holderMesh.castShadow = true;
    spindleSpinGroup.add(holderMesh);

    const holderCollarMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(15.2, 13.5, 7, 144),
      darkSteelMat
    );
    holderCollarMesh.position.set(0, 41.5, 0);
    holderCollarMesh.castShadow = true;
    spindleSpinGroup.add(holderCollarMesh);

    const cutterGroup = new THREE.Group();
    spindleSpinGroup.add(cutterGroup);

    zHeadGroup.add(spindleSpinGroup);

    const tipGlowMat = new THREE.MeshBasicMaterial({
      color: '#fb923c',
      transparent: true,
      opacity: 0,
    });
    const tipGlowMesh = new THREE.Mesh(new THREE.SphereGeometry(3.2, 48, 32), tipGlowMat);
    zHeadGroup.add(tipGlowMesh);

    const coolantCurve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(18, 28, 12),
      new THREE.Vector3(8, 12, 5),
      new THREE.Vector3(0, 0.5, 0)
    );
    const coolantMesh = new THREE.Mesh(
      new THREE.TubeGeometry(coolantCurve, 40, 0.9, 24, false),
      new THREE.MeshBasicMaterial({ color: '#7dd3fc', transparent: true, opacity: 0.65 })
    );
    coolantMesh.visible = false;
    zHeadGroup.add(coolantMesh);

    xCarriageGroup.add(zHeadGroup);
    yBridgeGroup.add(xCarriageGroup);
    scene.add(yBridgeGroup);

    sceneRefs.current.yBridgeGroup = yBridgeGroup;
    sceneRefs.current.xCarriageGroup = xCarriageGroup;
    sceneRefs.current.zHeadGroup = zHeadGroup;
    sceneRefs.current.zColumnRamMesh = zColumnRamMesh;
    sceneRefs.current.spindleBracketMesh = spindleBracketMesh;
    sceneRefs.current.spindleHousingMesh = spindleHousingMesh;
    sceneRefs.current.spindleNoseMesh = spindleNoseMesh;
    sceneRefs.current.spindleSpinGroup = spindleSpinGroup;
    sceneRefs.current.cutterGroup = cutterGroup;
    sceneRefs.current.holderMesh = holderMesh;
    sceneRefs.current.holderCollarMesh = holderCollarMesh;
    sceneRefs.current.holderMat = holderMat;
    sceneRefs.current.tipGlowMesh = tipGlowMesh;
    sceneRefs.current.tipGlowMat = tipGlowMat;
    sceneRefs.current.coolantMesh = coolantMesh;

    // --- 6. COLLISION MARKER ---
    const collisionMarker = new THREE.Group();
    const colSphere = new THREE.Mesh(
      new THREE.SphereGeometry(7, 36, 24),
      new THREE.MeshBasicMaterial({
        color: '#ef4444',
        transparent: true,
        opacity: 0.42,
        wireframe: true,
      })
    );
    collisionMarker.add(colSphere);
    collisionMarker.visible = false;
    scene.add(collisionMarker);
    sceneRefs.current.collisionMarker = collisionMarker;

    // --- 7. 3D INSTANCED CHIPS & SPARKS ---
    const chipGeo = new THREE.TorusGeometry(1.5, 0.32, 16, 36, Math.PI * 1.3);
    const chipMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.32,
      metalness: 0.82,
    });
    const chipsMesh = new THREE.InstancedMesh(chipGeo, chipMat, MAX_CHIPS_RENDER);
    chipsMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    chipsMesh.frustumCulled = false;
    chipsMesh.count = 0;
    scene.add(chipsMesh);
    sceneRefs.current.chipsMesh = chipsMesh;

    const sparkGeo = new THREE.BoxGeometry(2.4, 0.4, 0.4);
    const sparkMat = new THREE.MeshBasicMaterial({ color: '#fb923c' });
    const sparksMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, 80);
    sparksMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    sparksMesh.frustumCulled = false;
    sparksMesh.count = 0;
    scene.add(sparksMesh);
    sceneRefs.current.sparksMesh = sparksMesh;

    const gcodePathGroup = new THREE.Group();
    scene.add(gcodePathGroup);
    sceneRefs.current.gcodePathGroup = gcodePathGroup;

    rebuildWorkpieceGeometry();
    rebuildToolGeometry();

    const resizeObserver = new ResizeObserver(() => {
      if (!host) return;
      const w = Math.max(320, host.clientWidth);
      const h = Math.max(320, host.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(host);

    sceneRefs.current.camera = camera;
    sceneRefs.current.controls = controls;
    sceneRefs.current.renderer = renderer;

    let rafId = 0;
    let timeoutId = 0;
    let disposed = false;
    let lastTime = performance.now();

    const drawLoupe2D = () => {
      const loupeCanvas = loupeCanvasRef.current;
      const { showLoupe: loupe, tool: tl, toolPos: tp, stock: st, metrics: mt } = stateRef.current;
      if (!loupe || !loupeCanvas) return;
      const ctx = loupeCanvas.getContext('2d');
      if (!ctx) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = 196;
      const h = 136;
      if (loupeCanvas.width !== w * dpr || loupeCanvas.height !== h * dpr) {
        loupeCanvas.width = w * dpr;
        loupeCanvas.height = h * dpr;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, w, h);

      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 10px "DM Sans", sans-serif';
      ctx.fillText(`Coupe X-Z (Y=${tp.y.toFixed(0)}) · Ø${Number(tl.diameterMm.toFixed(1))} mm`, 10, 15);

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 21, w, h - 21);
      ctx.clip();

      const scale = 2.6;
      const cx = w * 0.5;
      const cyTop = 62;
      const mat = MATERIALS[st.materialId];
      const hm = heightMapRef.current;
      const L = st.lengthXMm;
      const W = st.widthYMm;
      const H = st.heightZMm;
      const iy = Math.max(
        0,
        Math.min(Math.floor(W / GRID_STEP_MM), Math.round(tp.y / GRID_STEP_MM))
      );
      const nx = Math.min(GRID_NX - 1, Math.floor(L / GRID_STEP_MM));

      const halfSpanMm = w / (2 * scale) + 2;
      const ixMinLoupe = Math.max(0, Math.floor((tp.x - halfSpanMm) / GRID_STEP_MM));
      const ixMaxLoupe = Math.min(nx, Math.ceil((tp.x + halfSpanMm) / GRID_STEP_MM));

      ctx.fillStyle = mat.machinedMid;
      ctx.beginPath();
      let started = false;
      for (let ix = ixMinLoupe; ix <= ixMaxLoupe; ix++) {
        const px = cx + (ix * GRID_STEP_MM - tp.x) * scale;
        const py = cyTop - hm[gridIndex(ix, iy)] * scale;
        if (!started) {
          ctx.moveTo(px, cyTop + H * scale);
          ctx.lineTo(px, py);
          started = true;
        } else {
          ctx.lineTo(px, py);
        }
      }
      if (started) {
        const lastX = cx + (ixMaxLoupe * GRID_STEP_MM - tp.x) * scale;
        ctx.lineTo(lastX, cyTop + H * scale);
        ctx.closePath();
        ctx.fill();
      }

      ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(8, cyTop);
      ctx.lineTo(w - 8, cyTop);
      ctx.stroke();
      ctx.setLineDash([]);

      const toolR = tl.diameterMm / 2;
      const cutH = tl.fluteLengthMm;
      const tipY = cyTop - tp.z * scale;

      ctx.fillStyle =
        tl.coating === 'carbide_tin'
          ? '#eab308'
          : tl.coating === 'carbide_tialn'
          ? '#7c3aed'
          : '#cbd5e1';
      ctx.strokeStyle = mt.activeCollision ? '#ef4444' : '#fef08a';
      ctx.lineWidth = 1.3;

      ctx.beginPath();
      const samples = 24;
      for (let s = -samples; s <= samples; s++) {
        const rSigned = (s / samples) * toolR;
        const offZ = getToolBottomOffsetZ(tl, Math.abs(rSigned));
        const px = cx + rSigned * scale;
        const py = tipY - offZ * scale;
        if (s === -samples) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.lineTo(cx + toolR * scale, tipY - cutH * scale);
      ctx.lineTo(cx - toolR * scale, tipY - cutH * scale);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#f97316';
      ctx.beginPath();
      ctx.arc(cx, tipY, 2.4, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
      ctx.restore();
    };

    const projectAnatomyPins = (viewW: number, viewH: number) => {
      if (!stateRef.current.showAnatomyPins) return;
      const st = stateRef.current.stock;
      const tp = stateRef.current.toolPos;
      const stockTopY = getStockTopWorldY(st);
      const threeToolX = tp.x - st.lengthXMm / 2;
      const threeToolZ = st.widthYMm / 2 - tp.y;

      const stickout = Math.max(stateRef.current.tool.fluteLengthMm + 2, stateRef.current.tool.toolStickoutMm);
      const anchors: Record<string, [number, number, number]> = {
        column: [-255, 220, threeToolZ - 72],
        spindle_head: [threeToolX, stockTopY + tp.z + stickout + 49, threeToolZ],
        tool_holder: [threeToolX, stockTopY + tp.z + stickout + 11, threeToolZ],
        workpiece: [0, stockTopY + 2, 0],
        vise: [0, VISE_SLIDE_TOP_Y + 12, st.widthYMm / 2 + 16],
        table_x: [-150, TABLE_TOP_Y, 100],
        saddle_y: [255, -74, 100],
      };

      for (const part of MILL_ANATOMY_PARTS) {
        const el = pinElsRef.current[part.id];
        if (!el) continue;
        const pos = anchors[part.anchorZone] || [0, 0, 0];
        _scratchVec.set(pos[0], pos[1], pos[2]).project(camera);
        if (_scratchVec.z > 1) {
          el.style.opacity = '0';
          el.style.pointerEvents = 'none';
          continue;
        }
        const sx = (_scratchVec.x * 0.5 + 0.5) * viewW;
        const sy = (-_scratchVec.y * 0.5 + 0.5) * viewH;
        el.style.opacity = '1';
        el.style.pointerEvents = 'auto';
        el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%)`;
      }
    };

    const tick = (now: number) => {
      if (disposed) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const {
        stock: st,
        params: pr,
        toolPos: tp,
        metrics: mt,
        spindleRunning: running,
      } = stateRef.current;

      const stockTopY = getStockTopWorldY(st);

      if (running) {
        const visualRadPerSec = Math.min(34, (pr.spindleRpm / 60) * 1.3 + 2.2);
        sceneRefs.current.spindleAngle =
          (sceneRefs.current.spindleAngle + visualRadPerSec * dt) % (Math.PI * 2);
      }
      if (sceneRefs.current.spindleSpinGroup) {
        // Negative Y rotation = clockwise (sens horaire M03) looking down from +Y
        sceneRefs.current.spindleSpinGroup.rotation.y = -sceneRefs.current.spindleAngle;
      }

      const threeToolX = tp.x - st.lengthXMm / 2;
      const threeToolZ = st.widthYMm / 2 - tp.y;
      const threeToolY = stockTopY + tp.z;

      if (sceneRefs.current.yBridgeGroup) {
        sceneRefs.current.yBridgeGroup.position.z = threeToolZ;
      }
      if (sceneRefs.current.xCarriageGroup) {
        sceneRefs.current.xCarriageGroup.position.x = threeToolX;
      }
      if (sceneRefs.current.zHeadGroup) {
        sceneRefs.current.zHeadGroup.position.y = threeToolY;
      }

      if (sceneRefs.current.holderMat) {
        if (mt.activeCollision && mt.activeCollision.target !== 'shank_depth') {
          sceneRefs.current.holderMat.color.set('#991b1b');
          sceneRefs.current.holderMat.emissive.set('#7f1d1d');
        } else {
          sceneRefs.current.holderMat.color.set('#334155');
          sceneRefs.current.holderMat.emissive.set('#000000');
        }
      }
      if (sceneRefs.current.shankMat) {
        if (mt.activeCollision?.target === 'shank_depth') {
          sceneRefs.current.shankMat.color.set('#ef4444');
          sceneRefs.current.shankMat.emissive.set('#991b1b');
        } else {
          sceneRefs.current.shankMat.color.set('#94a3b8');
          sceneRefs.current.shankMat.emissive.set('#000000');
        }
      }

      if (sceneRefs.current.collisionMarker) {
        if (mt.activeCollision) {
          sceneRefs.current.collisionMarker.visible = true;
          sceneRefs.current.collisionMarker.position.set(
            mt.activeCollision.contactX - st.lengthXMm / 2,
            stockTopY + mt.activeCollision.contactZ,
            st.widthYMm / 2 - mt.activeCollision.contactY
          );
          sceneRefs.current.collisionMarker.rotation.y += dt * 3.5;
        } else {
          sceneRefs.current.collisionMarker.visible = false;
        }
      }

      if (sceneRefs.current.coolantMesh) {
        sceneRefs.current.coolantMesh.visible = pr.coolantOn && running;
      }

      if (sceneRefs.current.tipGlowMat) {
        const targetGlow = mt.isCuttingNow ? 0.72 : 0;
        sceneRefs.current.tipGlowMat.opacity = THREE.MathUtils.damp(
          sceneRefs.current.tipGlowMat.opacity,
          targetGlow,
          18,
          dt
        );
        sceneRefs.current.tipGlowMat.color.set(pr.coolantOn ? '#7dd3fc' : '#fb923c');
      }

      const chips = chipsRef.current;
      const rotMap = sceneRefs.current.chipRotMap;
      const trayFloorCncZ = -63 - stockTopY;

      for (let i = chips.length - 1; i >= 0; i--) {
        const c = chips[i];
        let rot = rotMap.get(c.id);
        if (!rot) {
          rot = {
            rx: Math.random() * Math.PI * 2,
            ry: Math.random() * Math.PI * 2,
            rz: Math.random() * Math.PI * 2,
          };
          rotMap.set(c.id, rot);
        }

        c.age += dt;
        if (!c.settled) {
          c.vz -= 290 * dt;
          c.vx *= 1 - 0.5 * dt;
          c.vy *= 1 - 0.5 * dt;

          c.x += c.vx * dt;
          c.y += c.vy * dt;
          c.z += c.vz * dt;

          c.angle += c.angularVel * dt;
          rot.rx += c.angularVel * 0.8 * dt;
          rot.ry += c.angularVel * 0.7 * dt;

          const floorLimit =
            c.x >= 0 && c.x <= st.lengthXMm && c.y >= 0 && c.y <= st.widthYMm
              ? 0.6
              : trayFloorCncZ;

          if (c.z <= floorLimit) {
            if (c.shape === 'spark') {
              rotMap.delete(c.id);
              chips.splice(i, 1);
              continue;
            }
            if (Math.abs(c.vz) > 36) {
              c.z = floorLimit;
              c.vz = -c.vz * 0.24;
              c.vx *= 0.45;
              c.vy *= 0.45;
              c.angularVel *= 0.3;
            } else {
              c.z = floorLimit;
              c.vx = 0;
              c.vy = 0;
              c.vz = 0;
              c.angularVel = 0;
              c.settled = true;
            }
          }
        } else if (c.age > 20) {
          c.alpha -= dt * 0.45;
          if (c.alpha <= 0) {
            rotMap.delete(c.id);
            chips.splice(i, 1);
          }
        }
      }

      if (chips.length > MAX_CHIPS_RENDER) {
        const removed = chips.splice(0, chips.length - MAX_CHIPS_RENDER);
        for (const r of removed) rotMap.delete(r.id);
      }

      const chipsMesh = sceneRefs.current.chipsMesh;
      const sparksMesh = sceneRefs.current.sparksMesh;
      if (chipsMesh && sparksMesh) {
        let chipCount = 0;
        let sparkCount = 0;

        for (let i = 0; i < chips.length; i++) {
          const c = chips[i];
          const rot = rotMap.get(c.id);
          if (!rot) continue;

          const wx = c.x - st.lengthXMm / 2;
          const wy = stockTopY + c.z;
          const wz = st.widthYMm / 2 - c.y;

          if (c.shape === 'spark') {
            if (sparkCount < 80) {
              _scratchPos.set(wx, wy, wz);
              _scratchEuler.set(rot.rx, rot.ry, c.angle);
              _scratchQuat.setFromEuler(_scratchEuler);
              _scratchScale.setScalar(1);
              _scratchMatrix.compose(_scratchPos, _scratchQuat, _scratchScale);
              sparksMesh.setMatrixAt(sparkCount, _scratchMatrix);
              sparkCount++;
            }
          } else if (chipCount < MAX_CHIPS_RENDER) {
            _scratchPos.set(wx, wy, wz);
            _scratchEuler.set(c.settled ? Math.PI / 2 : rot.rx, rot.ry, c.angle);
            _scratchQuat.setFromEuler(_scratchEuler);
            const s = c.shape === 'fragment' ? 0.65 : c.shape === 'ribbon' ? 1.15 : 0.9;
            _scratchScale.set(s, s, s);
            _scratchMatrix.compose(_scratchPos, _scratchQuat, _scratchScale);
            chipsMesh.setMatrixAt(chipCount, _scratchMatrix);
            _scratchColor.set(c.color);
            chipsMesh.setColorAt(chipCount, _scratchColor);
            chipCount++;
          }
        }

        chipsMesh.count = chipCount;
        chipsMesh.instanceMatrix.needsUpdate = true;
        if (chipsMesh.instanceColor) chipsMesh.instanceColor.needsUpdate = true;

        sparksMesh.count = sparkCount;
        sparksMesh.instanceMatrix.needsUpdate = true;
      }

      if (cameraAnimRef.current.active) {
        camera.position.x = THREE.MathUtils.damp(
          camera.position.x,
          cameraAnimRef.current.targetPos.x,
          7,
          dt
        );
        camera.position.y = THREE.MathUtils.damp(
          camera.position.y,
          cameraAnimRef.current.targetPos.y,
          7,
          dt
        );
        camera.position.z = THREE.MathUtils.damp(
          camera.position.z,
          cameraAnimRef.current.targetPos.z,
          7,
          dt
        );
        controls.target.x = THREE.MathUtils.damp(
          controls.target.x,
          cameraAnimRef.current.targetLookAt.x,
          7,
          dt
        );
        controls.target.y = THREE.MathUtils.damp(
          controls.target.y,
          cameraAnimRef.current.targetLookAt.y,
          7,
          dt
        );
        controls.target.z = THREE.MathUtils.damp(
          controls.target.z,
          cameraAnimRef.current.targetLookAt.z,
          7,
          dt
        );
        if (
          camera.position.distanceTo(cameraAnimRef.current.targetPos) < 0.4 &&
          controls.target.distanceTo(cameraAnimRef.current.targetLookAt) < 0.25
        ) {
          cameraAnimRef.current.active = false;
        }
      }

      controls.update();
      renderer.render(scene, camera);

      const viewW = host.clientWidth || width;
      const viewH = host.clientHeight || height;
      projectAnatomyPins(viewW, viewH);
      drawLoupe2D();

      if (isSoftwareGl) {
        timeoutId = window.setTimeout(() => {
          if (!disposed) {
            rafId = requestAnimationFrame(tick);
          }
        }, 16);
      } else {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      clearTimeout(timeoutId);
      resizeObserver.disconnect();
      controls.removeEventListener('start', handleControlStart);
      controls.removeEventListener('end', handleControlEnd);
      controls.dispose();

      scene.traverse((obj) => {
        if (
          obj instanceof THREE.Mesh ||
          obj instanceof THREE.InstancedMesh ||
          obj instanceof THREE.Line
        ) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material?.dispose();
          }
        }
      });

      envRT.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === host) {
        host.removeChild(renderer.domElement);
      }
    };
  }, [chipsRef, heightMapRef]);

  useEffect(() => {
    rebuildWorkpieceGeometry();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    stock.lengthXMm,
    stock.widthYMm,
    stock.heightZMm,
    stock.viseClampingHeightMm,
    stock.materialId,
    profileTick,
  ]);

  useEffect(() => {
    rebuildToolGeometry();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    tool.categoryId,
    tool.diameterMm,
    tool.flutesCount,
    tool.tipAngleDeg,
    tool.threadPitchMm,
    tool.fluteLengthMm,
    tool.toolStickoutMm,
    tool.coating,
  ]);

  useEffect(() => {
    const group = sceneRefs.current.gcodePathGroup;
    if (!group) return;

    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
      if (child instanceof THREE.Line) {
        child.geometry.dispose();
        if (Array.isArray(child.material)) {
          child.material.forEach((m) => m.dispose());
        } else {
          child.material.dispose();
        }
      }
    }

    if (!showGCodePath || !gcodeSegments || gcodeSegments.length === 0) return;

    const stockTopY = getStockTopWorldY(stock);
    const halfL = stock.lengthXMm / 2;
    const halfW = stock.widthYMm / 2;

    const rapidPositions: number[] = [];
    const feedPositions: number[] = [];
    const activePositions: number[] = [];

    for (const seg of gcodeSegments) {
      if (seg.points.length < 2) continue;
      const isActive = activeGCodeLine !== null && seg.lineIndex === activeGCodeLine;
      const targetArr = isActive
        ? activePositions
        : seg.kind === 'rapid'
        ? rapidPositions
        : feedPositions;

      for (let i = 0; i < seg.points.length - 1; i++) {
        const a = seg.points[i];
        const b = seg.points[i + 1];
        targetArr.push(
          a.x - halfL,
          stockTopY + a.z + 0.15,
          halfW - a.y,
          b.x - halfL,
          stockTopY + b.z + 0.15,
          halfW - b.y
        );
      }
    }

    if (rapidPositions.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(rapidPositions, 3));
      const mat = new THREE.LineDashedMaterial({
        color: '#f59e0b',
        dashSize: 3.5,
        gapSize: 2.2,
        transparent: true,
        opacity: 0.65,
      });
      const line = new THREE.LineSegments(geo, mat);
      line.computeLineDistances();
      group.add(line);
    }

    if (feedPositions.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(feedPositions, 3));
      const mat = new THREE.LineBasicMaterial({
        color: '#38bdf8',
        transparent: true,
        opacity: 0.92,
      });
      const line = new THREE.LineSegments(geo, mat);
      group.add(line);
    }

    if (activePositions.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(activePositions, 3));
      const mat = new THREE.LineBasicMaterial({
        color: '#34d399',
        transparent: true,
        opacity: 1.0,
      });
      const line = new THREE.LineSegments(geo, mat);
      group.add(line);
    }
  }, [
    gcodeSegments,
    showGCodePath,
    activeGCodeLine,
    stock.lengthXMm,
    stock.widthYMm,
    stock.heightZMm,
    stock.viseClampingHeightMm,
  ]);

  const projectPointerToPlane = (
    clientX: number,
    clientY: number,
    mode: 'xy' | 'z'
  ) => {
    const renderer = sceneRefs.current.renderer;
    const camera = sceneRefs.current.camera;
    if (!renderer || !camera) return null;

    const rect = renderer.domElement.getBoundingClientRect();
    _scratchRayOrigin.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    _scratchRayOrigin.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    _scratchRaycaster.setFromCamera(_scratchRayOrigin, camera);

    const st = stateRef.current.stock;
    const tp = stateRef.current.toolPos;
    const stockTopY = getStockTopWorldY(st);

    if (mode === 'xy') {
      _xyCuttingPlane.constant = -(stockTopY + tp.z);
      const hit = _scratchRaycaster.ray.intersectPlane(_xyCuttingPlane, _scratchHit);
      if (!hit) return null;
      return {
        x: hit.x + st.lengthXMm / 2,
        y: st.widthYMm / 2 - hit.z,
        z: tp.z,
      };
    } else {
      const threeToolZ = st.widthYMm / 2 - tp.y;
      _xzVerticalPlane.constant = threeToolZ;
      const hit = _scratchRaycaster.ray.intersectPlane(_xzVerticalPlane, _scratchHit);
      if (!hit) return null;
      return {
        x: hit.x + st.lengthXMm / 2,
        y: tp.y,
        z: hit.y - stockTopY,
      };
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    if (e.button !== 0 || stateRef.current.isAutoRunning) return;

    const effectiveMode: 'xy' | 'z' = e.shiftKey ? 'z' : dragAxisMode;
    const hit = projectPointerToPlane(e.clientX, e.clientY, effectiveMode);
    if (!hit) return;

    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDraggingTool(true);
    dragStartRef.current = {
      mode: effectiveMode,
      startHitX: hit.x,
      startHitY: hit.y,
      startHitZ: hit.z,
      startTool: { ...stateRef.current.toolPos },
    };

    if (effectiveMode === 'xy') {
      stateRef.current.onToolMove(hit.x, hit.y, stateRef.current.toolPos.z);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingTool || stateRef.current.isAutoRunning || !dragStartRef.current) return;
    const ds = dragStartRef.current;
    const hit = projectPointerToPlane(e.clientX, e.clientY, ds.mode);
    if (!hit) return;

    if (ds.mode === 'xy') {
      stateRef.current.onToolMove(hit.x, hit.y, stateRef.current.toolPos.z);
    } else {
      const dz = hit.z - ds.startHitZ;
      stateRef.current.onToolMove(ds.startTool.x, ds.startTool.y, ds.startTool.z + dz);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isDraggingTool) {
      setIsDraggingTool(false);
      dragStartRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  return (
    <div
      className="relative w-full h-[400px] sm:h-[460px] lg:h-[510px] rounded-xl overflow-hidden border border-slate-800 bg-slate-950 select-none"
      onContextMenu={(e) => e.preventDefault()}
    >
      <div
        ref={hostRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className={`w-full h-full touch-none ${
          isOrbiting
            ? 'cursor-grabbing'
            : isAutoRunning
            ? 'cursor-wait'
            : isDraggingTool
            ? 'cursor-grabbing'
            : dragAxisMode === 'z'
            ? 'cursor-ns-resize'
            : 'cursor-crosshair'
        }`}
      />

      {webglError && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-950 text-slate-200 text-sm p-6 text-center">
          {webglError}
        </div>
      )}

      {showAnatomyPins && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          {MILL_ANATOMY_PARTS.map((part) => {
            const isSelected = selectedAnatomyId === part.id;
            return (
              <button
                key={part.id}
                ref={(el) => {
                  pinElsRef.current[part.id] = el;
                }}
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectAnatomy(isSelected ? null : part.id);
                }}
                style={{ opacity: 0, left: 0, top: 0 }}
                className={`absolute w-7 h-7 rounded-full font-mono text-[11px] font-semibold flex items-center justify-center border transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-sky-600 border-sky-200 text-white shadow-lg'
                    : 'bg-slate-900 border-sky-400 text-white hover:bg-sky-700'
                }`}
                title={`${part.number} · ${part.title}`}
              >
                {part.number}
              </button>
            );
          })}
        </div>
      )}

      {/* Live 3-Axis DRO Strip (X, Y, Z) */}
      <div
        onPointerDown={(e) => e.stopPropagation()}
        className="absolute top-3 left-3 flex flex-wrap items-center gap-2 rounded-lg bg-slate-900/95 border border-slate-700 px-3 py-1.5 text-xs text-slate-200"
      >
        <div className="flex items-center gap-1 font-mono">
          <span className="text-rose-400 font-semibold">X</span>
          <strong className="text-sky-300">
            {(axisZero.xMm !== null ? toolPos.x - axisZero.xMm : toolPos.x).toFixed(1)}
          </strong>
          <button
            type="button"
            onClick={() => onZeroAxis('x')}
            title="Mettre l'axe X à 0 à la position actuelle"
            className={`px-1.5 py-0.5 rounded text-[10px] font-sans font-semibold border transition-colors cursor-pointer ${
              axisZero.xMm !== null
                ? 'bg-sky-600 border-sky-400 text-white'
                : 'bg-slate-800 border-slate-600 text-slate-200 hover:bg-slate-700'
            }`}
          >
            X=0
          </button>
        </div>

        <span className="text-slate-600" aria-hidden="true">
          ·
        </span>

        <div className="flex items-center gap-1 font-mono">
          <span className="text-emerald-400 font-semibold">Y</span>
          <strong className="text-sky-300">
            {(axisZero.yMm !== null ? toolPos.y - axisZero.yMm : toolPos.y).toFixed(1)}
          </strong>
          <button
            type="button"
            onClick={() => onZeroAxis('y')}
            title="Mettre l'axe Y à 0 à la position actuelle"
            className={`px-1.5 py-0.5 rounded text-[10px] font-sans font-semibold border transition-colors cursor-pointer ${
              axisZero.yMm !== null
                ? 'bg-sky-600 border-sky-400 text-white'
                : 'bg-slate-800 border-slate-600 text-slate-200 hover:bg-slate-700'
            }`}
          >
            Y=0
          </button>
        </div>

        <span className="text-slate-600" aria-hidden="true">
          ·
        </span>

        <div className="flex items-center gap-1 font-mono">
          <span className="text-sky-400 font-semibold">Z</span>
          <strong className="text-sky-300">
            {(axisZero.zMm !== null ? toolPos.z - axisZero.zMm : toolPos.z).toFixed(1)}
          </strong>
          <button
            type="button"
            onClick={() => onZeroAxis('z')}
            title="Mettre l'axe Z à 0 à la position actuelle"
            className={`px-1.5 py-0.5 rounded text-[10px] font-sans font-semibold border transition-colors cursor-pointer ${
              axisZero.zMm !== null
                ? 'bg-sky-600 border-sky-400 text-white'
                : 'bg-slate-800 border-slate-600 text-slate-200 hover:bg-slate-700'
            }`}
          >
            Z=0
          </button>
        </div>

        {(axisZero.xMm !== null || axisZero.yMm !== null || axisZero.zMm !== null) && (
          <button
            type="button"
            onClick={() => onZeroAxis('reset')}
            className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-800 border border-slate-600 text-slate-300 hover:text-white hover:bg-slate-700 cursor-pointer"
          >
            Abs
          </button>
        )}

        <div className="h-3.5 w-px bg-slate-700 mx-0.5" />

        <div className="flex items-center gap-1 bg-slate-800 p-0.5 rounded">
          <button
            type="button"
            onClick={() => setDragAxisMode('xy')}
            className={`px-1.5 py-0.5 rounded text-[10px] font-medium cursor-pointer ${
              dragAxisMode === 'xy' ? 'bg-sky-600 text-white' : 'text-slate-300 hover:text-white'
            }`}
          >
            Plan X-Y
          </button>
          <button
            type="button"
            onClick={() => setDragAxisMode('z')}
            className={`px-1.5 py-0.5 rounded text-[10px] font-medium cursor-pointer ${
              dragAxisMode === 'z' ? 'bg-sky-600 text-white' : 'text-slate-300 hover:text-white'
            }`}
          >
            Plongée Z
          </button>
        </div>
      </div>

      {showLoupe && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="hidden sm:block absolute top-3 right-3 rounded-lg overflow-hidden border border-slate-700 bg-slate-900 shadow-lg"
        >
          <canvas ref={loupeCanvasRef} className="w-[196px] h-[136px] block" />
        </div>
      )}

      <div
        onPointerDown={(e) => e.stopPropagation()}
        className="absolute bottom-2.5 right-3 flex items-center gap-1 rounded-lg bg-slate-900/95 border border-slate-700 p-1 text-[11px]"
      >
        {(
          [
            { id: 'three_quarter', label: 'Vue 3/4' },
            { id: 'top', label: 'Vue Dessus (XY)' },
            { id: 'front_xz', label: 'Vue Face (XZ)' },
          ] as const
        ).map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => applyCameraPreset(p.id)}
            className={`px-2 py-1 rounded-md font-medium transition-colors whitespace-nowrap cursor-pointer ${
              activePreset === p.id
                ? 'bg-sky-600 text-white'
                : 'text-slate-300 hover:text-white hover:bg-slate-800'
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>

      <div className="pointer-events-none absolute bottom-2.5 left-3 text-[11px] text-slate-300 bg-slate-900/95 px-2.5 py-1 rounded-md border border-slate-700">
        {isAutoRunning
          ? 'Cycle automatique · Clic droit : caméra · Molette : zoom'
          : `Clic gauche : ${
              dragAxisMode === 'xy' ? 'X-Y (Shift = Z)' : 'axe Z'
            } · Flèches : X/Y · R/F : Z (${
              keyboardSpeedMmSec === 0.1 ? '0,1' : keyboardSpeedMmSec
            } mm/s)`}
      </div>
    </div>
  );
};
