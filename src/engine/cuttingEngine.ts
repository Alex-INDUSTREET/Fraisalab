import {
  GRID_STEP_MM,
  MATERIALS,
  MILLING_TOOLS,
  TAP_SPECS,
} from '../data/latheData';
import {
  ActiveToolConfig,
  ChipParticle,
  CollisionInfo,
  CuttingParams,
  DrilledHoleRecord,
  MachiningMetrics,
  MaterialId,
  StockConfig,
} from '../types/lathe';

export const MIN_STOCK_X_MM = 40;
export const MAX_STOCK_X_MM = 300;
export const MIN_STOCK_Y_MM = 40;
export const MAX_STOCK_Y_MM = 250;
export const MIN_STOCK_Z_MM = 20;
export const MAX_STOCK_Z_MM = 200;

export const TRAVEL_X_MM = 400;
export const TRAVEL_Y_MM = 350;
export const TRAVEL_Z_MM = 300;

export const GRID_NX = Math.floor(MAX_STOCK_X_MM / GRID_STEP_MM) + 1; // 1201
export const GRID_NY = Math.floor(MAX_STOCK_Y_MM / GRID_STEP_MM) + 1; // 1001

export function getAxisTravelBounds(stock: StockConfig) {
  const halfTx = TRAVEL_X_MM / 2;
  const halfTy = TRAVEL_Y_MM / 2;
  const minZ = -stock.heightZMm - 4;
  return {
    minX: stock.lengthXMm / 2 - halfTx,
    maxX: stock.lengthXMm / 2 + halfTx,
    minY: stock.widthYMm / 2 - halfTy,
    maxY: stock.widthYMm / 2 + halfTy,
    minZ,
    maxZ: minZ + TRAVEL_Z_MM,
  };
}

export function gridIndex(ix: number, iy: number): number {
  return iy * GRID_NX + ix;
}

/**
 * Returns the Z height of the cutting envelope at radial distance rMm from the tool axis,
 * relative to the tool tip Z = 0.
 */
export function getToolBottomOffsetZ(tool: ActiveToolConfig, rMm: number): number {
  const toolR = tool.diameterMm / 2;
  if (rMm > toolR + 0.001) return Infinity;

  switch (tool.categoryId) {
    case 'fraise_cylindrique':
      return 0;

    case 'fraise_surfacer': {
      if (tool.tipAngleDeg <= 50) {
        const bevel = Math.min(2.5, toolR * 0.12);
        const flatR = Math.max(0, toolR - bevel);
        if (rMm > flatR) {
          return rMm - flatR;
        }
      }
      return 0;
    }

    case 'fraise_hemispherique': {
      const clampedR = Math.min(toolR, rMm);
      return toolR - Math.sqrt(Math.max(0, toolR * toolR - clampedR * clampedR));
    }

    case 'fraise_chanfrein': {
      const halfRad = ((tool.tipAngleDeg || 90) / 2) * (Math.PI / 180);
      return rMm / Math.tan(halfRad);
    }

    case 'foret_helicoidal': {
      const halfRad = ((tool.tipAngleDeg || 118) / 2) * (Math.PI / 180);
      return rMm / Math.tan(halfRad);
    }

    case 'taraud_machine': {
      const lead = (tool.threadPitchMm || 1.5) * 1.4;
      const t = Math.min(1, rMm / Math.max(0.5, toolR));
      return t * lead * 0.6;
    }
  }
}

/**
 * Maximum axial depth of cut per pass (ap max in mm) adapted to cutter, coating, flute length, and material.
 */
export function getToolMaxDepthOfCutMm(
  tool: ActiveToolConfig,
  materialId: MaterialId = 'steel_c45'
): number {
  let baseAp = 4.0;
  switch (tool.categoryId) {
    case 'fraise_surfacer':
      baseAp = tool.tipAngleDeg <= 50 ? 3.5 : 4.5;
      break;
    case 'fraise_cylindrique':
      baseAp = Math.min(10, tool.diameterMm * 0.65);
      break;
    case 'fraise_hemispherique':
      baseAp = Math.min(6, tool.diameterMm * 0.45);
      break;
    case 'fraise_chanfrein':
      baseAp = tool.diameterMm * 0.42;
      break;
    case 'foret_helicoidal':
      baseAp = Math.min(18, tool.diameterMm * 1.8); // peck drilling depth
      break;
    case 'taraud_machine':
      baseAp = 25; // full synchronized tapping depth inside pilot hole
      break;
  }

  const mat = MATERIALS[materialId];
  const matFactor =
    tool.categoryId === 'taraud_machine' ? 1.0 : mat.apFactor;
  const coatingFactor =
    tool.coating === 'hss' ? 0.68 : tool.coating === 'carbide_tin' ? 0.9 : 1.05;

  const fluteCap = Math.max(0.5, tool.fluteLengthMm);
  return Math.max(
    0.5,
    Math.min(fluteCap, Math.min(25.0, Math.round(baseAp * matFactor * coatingFactor * 10) / 10))
  );
}

/**
 * Checks physical collisions with vise jaws, vise parallels/bed, spindle collet holder,
 * or forbidden drill/tap lateral motion & missing pilot hole.
 */
export function detectMillingCollision(
  heightMap: Float32Array,
  stock: StockConfig,
  tool: ActiveToolConfig,
  toolX: number,
  toolY: number,
  toolZ: number,
  prevX: number,
  prevY: number,
  prevZ: number,
  drilledHoles: DrilledHoleRecord[]
): CollisionInfo | null {
  const spec = MILLING_TOOLS[tool.categoryId];
  const toolR = tool.diameterMm / 2;
  const L = stock.lengthXMm;
  const W = stock.widthYMm;
  const H = stock.heightZMm;
  const jawTopZ = -H + stock.viseClampingHeightMm;

  // 1. Vise jaws collision (front jaw Y in [-26, 0], back jaw Y in [W, W + 26], X scaled with jaw span)
  const jawSpanX = Math.max(156, L + 28);
  const jawPadX = (jawSpanX - L) / 2;
  const overlapsViseX = toolX + toolR > -jawPadX && toolX - toolR < L + jawPadX;
  const overlapsFrontJaw = toolY - toolR < -0.3 && toolY + toolR > -26;
  const overlapsBackJaw = toolY + toolR > W + 0.3 && toolY - toolR < W + 26;

  if (overlapsViseX && (overlapsFrontJaw || overlapsBackJaw) && toolZ < jawTopZ + 0.4) {
    return {
      target: 'vise_jaws',
      contactX: Math.max(0, Math.min(L, toolX)),
      contactY: overlapsFrontJaw ? 0 : W,
      contactZ: Math.min(jawTopZ, toolZ),
      message: `Collision outil ↔ mors de l’étau (Z = ${toolZ.toFixed(1)} mm < haut mors ${jawTopZ.toFixed(1)} mm) !`,
    };
  }

  // 2. Vise bed / parallels / machine table collision
  if (toolZ < -H - 2.2) {
    return {
      target: 'table_bed',
      contactX: toolX,
      contactY: toolY,
      contactZ: -H - 2.2,
      message: 'Collision outil ↔ cales rectifiées / table de fraiseuse ! Remontez en +Z.',
    };
  }

  // 3. Tool holder / collet chuck & non-cutting shank collision against raised workpiece shoulders
  const stickoutMm = Math.max(tool.fluteLengthMm + 2, tool.toolStickoutMm);
  const holderStartZ = toolZ + stickoutMm;
  const holderR = Math.max(toolR + 2, spec.shankDiameterMm / 2 + 8);
  const holderRSq = holderR * holderR;
  const nx = Math.min(GRID_NX - 1, Math.floor(L / GRID_STEP_MM));
  const ny = Math.min(GRID_NY - 1, Math.floor(W / GRID_STEP_MM));
  const checkStride = Math.max(1, Math.round(0.4 / GRID_STEP_MM));

  const ixMin = Math.max(0, Math.floor((toolX - holderR) / GRID_STEP_MM));
  const ixMax = Math.min(nx, Math.ceil((toolX + holderR) / GRID_STEP_MM));
  const iyMin = Math.max(0, Math.floor((toolY - holderR) / GRID_STEP_MM));
  const iyMax = Math.min(ny, Math.ceil((toolY + holderR) / GRID_STEP_MM));

  for (let iy = iyMin; iy <= iyMax; iy += checkStride) {
    const cy = iy * GRID_STEP_MM;
    const dy = cy - toolY;
    const dySq = dy * dy;
    const rowBase = iy * GRID_NX;
    for (let ix = ixMin; ix <= ixMax; ix += checkStride) {
      const cx = ix * GRID_STEP_MM;
      const dx = cx - toolX;
      if (dx * dx + dySq <= holderRSq) {
        const surfZ = heightMap[rowBase + ix];
        if (holderStartZ < surfZ - 0.3) {
          return {
            target: 'spindle_holder',
            contactX: cx,
            contactY: cy,
            contactZ: surfZ,
            message: `Collision porte-pince ER32 ↔ pièce à Z = ${surfZ.toFixed(1)} mm (sortie d’outil ${stickoutMm.toFixed(0)} mm dépassée).`,
          };
        }
      }
    }
  }

  // 3b. Non-cutting smooth shank / upper body collision above fluteLengthMm (Lc)
  const lateralMove = Math.hypot(toolX - prevX, toolY - prevY);
  const shankStartZ = toolZ + tool.fluteLengthMm;
  const shankR =
    tool.categoryId === 'fraise_surfacer'
      ? Math.max(toolR * 0.92, spec.shankDiameterMm / 2)
      : Math.max(toolR, spec.shankDiameterMm / 2);
  const checkR = !spec.supportsLateralCut ? Math.max(shankR, toolR + 0.45) : shankR;
  const checkRSq = checkR * checkR;
  const sIxMin = Math.max(0, Math.floor((toolX - checkR) / GRID_STEP_MM));
  const sIxMax = Math.min(nx, Math.ceil((toolX + checkR) / GRID_STEP_MM));
  const sIyMin = Math.max(0, Math.floor((toolY - checkR) / GRID_STEP_MM));
  const sIyMax = Math.min(ny, Math.ceil((toolY + checkR) / GRID_STEP_MM));
  const shankStride = Math.max(1, Math.round((toolR > 12 ? 0.4 : 0.2) / GRID_STEP_MM));

  if (sIxMax >= sIxMin && sIyMax >= sIyMin) {
    for (let iy = sIyMin; iy <= sIyMax; iy += shankStride) {
      const cy = iy * GRID_STEP_MM;
      const dy = cy - toolY;
      const dySq = dy * dy;
      const rowBase = iy * GRID_NX;
      for (let ix = sIxMin; ix <= sIxMax; ix += shankStride) {
        const cx = ix * GRID_STEP_MM;
        const dx = cx - toolX;
        if (dx * dx + dySq <= checkRSq) {
          const surfZ = heightMap[rowBase + ix];
          if (shankStartZ < surfZ - 0.3) {
            return {
              target: 'shank_depth',
              contactX: cx,
              contactY: cy,
              contactZ: surfZ,
              message: `Collision partie non coupante (hors goujure Lc = ${tool.fluteLengthMm} mm) ↔ matière à Z = ${surfZ.toFixed(1)} mm !`,
            };
          }
        }
      }
    }
  }

  // 4. Drill / Tap lateral movement inside solid material
  if (!spec.supportsLateralCut && lateralMove > 0.25) {
    const cxIdx = Math.max(0, Math.min(nx, Math.round(toolX / GRID_STEP_MM)));
    const cyIdx = Math.max(0, Math.min(ny, Math.round(toolY / GRID_STEP_MM)));
    if (toolX >= 0 && toolX <= L && toolY >= 0 && toolY <= W) {
      const surfZ = heightMap[gridIndex(cxIdx, cyIdx)];
      if (toolZ < surfZ - 0.4) {
        return {
          target: 'lateral_drill_tap',
          contactX: toolX,
          contactY: toolY,
          contactZ: toolZ,
          message:
            tool.categoryId === 'taraud_machine'
              ? 'Déplacement latéral (X/Y) interdit avec un taraud engagé dans le trou !'
              : 'Avance latérale (X/Y) interdite avec un foret engagé : dégagez en +Z avant de déplacer.',
        };
      }
    }
  }

  // 5. Tap requires a pre-drilled pilot hole!
  if (spec.requiresPilotHole && toolX >= 0 && toolX <= L && toolY >= 0 && toolY <= W) {
    const cxIdx = Math.max(0, Math.min(nx, Math.round(toolX / GRID_STEP_MM)));
    const cyIdx = Math.max(0, Math.min(ny, Math.round(toolY / GRID_STEP_MM)));
    const centerSurfZ = heightMap[gridIndex(cxIdx, cyIdx)];

    // Check if tool is plunging below top stock face or into material
    const matchingHole = drilledHoles.find(
      (h) => Math.hypot(h.x - toolX, h.y - toolY) <= 1.35
    );
    const tapSpec = TAP_SPECS[tool.diameterMm] || {
      label: `M${tool.diameterMm}`,
      pitchMm: tool.threadPitchMm,
      pilotDrillMm: tool.diameterMm - tool.threadPitchMm,
    };

    if (!matchingHole) {
      if (toolZ < centerSurfZ - 0.35) {
        return {
          target: 'tap_no_pilot_hole',
          contactX: toolX,
          contactY: toolY,
          contactZ: toolZ,
          message: `Avant-trou Ø ${tapSpec.pilotDrillMm.toFixed(1)} mm requis pour tarauder ${tapSpec.label} ! Percez d'abord au foret.`,
        };
      }
    } else {
      if (matchingHole.diameterMm < tapSpec.pilotDrillMm - 1.0 && toolZ < centerSurfZ - 0.35) {
        return {
          target: 'tap_no_pilot_hole',
          contactX: toolX,
          contactY: toolY,
          contactZ: toolZ,
          message: `Avant-trou Ø ${matchingHole.diameterMm.toFixed(1)} mm trop petit pour ${tapSpec.label} (mini Ø ${tapSpec.pilotDrillMm.toFixed(1)} mm).`,
        };
      }
      if (toolZ < -matchingHole.depthMm + 1.0 && prevZ >= toolZ) {
        return {
          target: 'tap_no_pilot_hole',
          contactX: toolX,
          contactY: toolY,
          contactZ: toolZ,
          message: `Fond du perçage atteint (${(-matchingHole.depthMm).toFixed(1)} mm) : ne forcez pas le taraud au fond !`,
        };
      }
    }
  }

  return null;
}

export interface CutStepResult {
  removedVolumeMm3: number;
  maxDepthCutMm: number;
  maxLateralCutMm: number;
  cutContactX: number | null;
  cutContactY: number | null;
  cutContactZ: number | null;
  collisionWarning: string | null;
  activeCollision: CollisionInfo | null;
  finalX: number;
  finalY: number;
  finalZ: number;
  wasBlocked: boolean;
  dirtyIxMin: number;
  dirtyIxMax: number;
  dirtyIyMin: number;
  dirtyIyMax: number;
}

/**
 * Applies 3-axis milling cutter sweep against the workpiece 2.5D heightmap.
 * Mutates `heightMap`, `machinedMask`, and `drilledHoles` in place for smooth 60fps interaction.
 */
export function applyMillingStep(
  heightMap: Float32Array,
  machinedMask: Uint8Array,
  drilledHoles: DrilledHoleRecord[],
  stock: StockConfig,
  tool: ActiveToolConfig,
  nextX: number,
  nextY: number,
  nextZ: number,
  prevX: number,
  prevY: number,
  prevZ: number,
  blockOnCollision: boolean = true
): CutStepResult {
  let removedVolumeMm3 = 0;
  let maxDepthCutMm = 0;
  let cutContactX: number | null = null;
  let cutContactY: number | null = null;
  let cutContactZ: number | null = null;
  let collisionWarning: string | null = null;
  let activeCollision: CollisionInfo | null = null;
  let finalX = nextX;
  let finalY = nextY;
  let finalZ = nextZ;
  let wasBlocked = false;
  let dirtyIxMin = Infinity;
  let dirtyIxMax = -Infinity;
  let dirtyIyMin = Infinity;
  let dirtyIyMax = -Infinity;

  const L = stock.lengthXMm;
  const W = stock.widthYMm;
  const H = stock.heightZMm;
  const nx = Math.min(GRID_NX - 1, Math.floor(L / GRID_STEP_MM));
  const ny = Math.min(GRID_NY - 1, Math.floor(W / GRID_STEP_MM));

  const mat = MATERIALS[stock.materialId];
  const toolR = tool.diameterMm / 2;
  const toolRSq = toolR * toolR;
  const toolMaxApMm = getToolMaxDepthOfCutMm(tool, stock.materialId);
  const spec = MILLING_TOOLS[tool.categoryId];
  const isFlatEndMill = tool.categoryId === 'fraise_cylindrique';
  const cellArea = GRID_STEP_MM * GRID_STEP_MM;

  const prevCollision = detectMillingCollision(
    heightMap,
    stock,
    tool,
    prevX,
    prevY,
    prevZ,
    prevX,
    prevY,
    prevZ,
    drilledHoles
  );

  const dist = Math.hypot(nextX - prevX, nextY - prevY, nextZ - prevZ);
  const subStepSpacing = Math.max(0.25, Math.min(1.5, toolR * 0.12));
  const subSteps = Math.max(1, Math.min(28, Math.ceil(dist / subStepSpacing)));

  let lastSafeX = prevX;
  let lastSafeY = prevY;
  let lastSafeZ = prevZ;
  let maxStepCutDz = 0;
  let maxMeasuredAeMm = 0;

  for (let s = 0; s <= subSteps; s++) {
    const t = subSteps === 0 ? 1 : s / subSteps;
    const cx = prevX + (nextX - prevX) * t;
    const cy = prevY + (nextY - prevY) * t;
    const cz = prevZ + (nextZ - prevZ) * t;

    const stepCol = detectMillingCollision(
      heightMap,
      stock,
      tool,
      cx,
      cy,
      cz,
      lastSafeX,
      lastSafeY,
      lastSafeZ,
      drilledHoles
    );

    if (stepCol) {
      activeCollision = stepCol;
      collisionWarning = stepCol.message;

      if (blockOnCollision && !prevCollision && s > 0) {
        finalX = lastSafeX;
        finalY = lastSafeY;
        finalZ = lastSafeZ;
        wasBlocked = true;
        break;
      }
      if (blockOnCollision && prevCollision) {
        const movingUp = cz > prevZ + 0.01;
        if (!movingUp) {
          finalX = lastSafeX;
          finalY = lastSafeY;
          finalZ = lastSafeZ;
          wasBlocked = true;
          break;
        }
      }
    }

    const ixMin = Math.max(0, Math.floor((cx - toolR) / GRID_STEP_MM));
    const ixMax = Math.min(nx, Math.ceil((cx + toolR) / GRID_STEP_MM));
    const iyMin = Math.max(0, Math.floor((cy - toolR) / GRID_STEP_MM));
    const iyMax = Math.min(ny, Math.ceil((cy + toolR) / GRID_STEP_MM));

    if (ixMax >= ixMin && iyMax >= iyMin) {
      // Pre-check axial/lateral depth overload against material-adapted ap max
      const moveLat = Math.hypot(cx - lastSafeX, cy - lastSafeY);
      const isEngagingMove = cz < lastSafeZ - 0.05 || moveLat > 0.05;
      if (isEngagingMove && tool.categoryId !== 'taraud_machine') {
        let stepMaxDz = 0;
        const apStride = Math.max(1, Math.round(0.3 / GRID_STEP_MM));
        for (let iy = iyMin; iy <= iyMax; iy += apStride) {
          const py = iy * GRID_STEP_MM;
          const dy = py - cy;
          const dySq = dy * dy;
          const rowBase = iy * GRID_NX;
          for (let ix = ixMin; ix <= ixMax; ix += apStride) {
            const px = ix * GRID_STEP_MM;
            const dx = px - cx;
            const rSq = dx * dx + dySq;
            if (rSq > toolRSq) continue;
            const r = isFlatEndMill ? 0 : Math.sqrt(rSq);
            const envZ = Math.max(-H, cz + (isFlatEndMill ? 0 : getToolBottomOffsetZ(tool, r)));
            const oldZ = heightMap[rowBase + ix];
            const dz = oldZ - envZ;
            if (dz > stepMaxDz) stepMaxDz = dz;
          }
        }

        if (stepMaxDz > maxStepCutDz) maxStepCutDz = stepMaxDz;

        if (stepMaxDz > toolMaxApMm + 0.25) {
          const overloadCol: CollisionInfo = {
            target: 'overload_ap',
            contactX: cx,
            contactY: cy,
            contactZ: cz,
            message: `Prise de passe excessive sur ${mat.name} : ap = ${stepMaxDz.toFixed(1)} mm > max ${toolMaxApMm.toFixed(1)} mm ! Réduisez la profondeur en Z.`,
          };
          activeCollision = overloadCol;
          collisionWarning = overloadCol.message;
          if (blockOnCollision && s > 0) {
            finalX = lastSafeX;
            finalY = lastSafeY;
            finalZ = lastSafeZ;
            wasBlocked = true;
            break;
          }
        }
      }

      lastSafeX = cx;
      lastSafeY = cy;
      lastSafeZ = cz;
      finalX = cx;
      finalY = cy;
      finalZ = cz;

      if (tool.categoryId === 'taraud_machine') {
        const hole = drilledHoles.find((h) => Math.hypot(h.x - cx, h.y - cy) <= 1.35);
        if (hole && cz < -0.3) {
          hole.tappedPitchMm = tool.threadPitchMm;
          const tapOuterRSq = (toolR + 0.5) * (toolR + 0.5);
          const tapInnerR = Math.max(0, hole.diameterMm / 2 - 1.2);
          const tapInnerRSq = tapInnerR * tapInnerR;
          for (let iy = iyMin; iy <= iyMax; iy++) {
            const py = iy * GRID_STEP_MM;
            const dy = py - cy;
            const dySq = dy * dy;
            const rowBase = iy * GRID_NX;
            for (let ix = ixMin; ix <= ixMax; ix++) {
              const px = ix * GRID_STEP_MM;
              const dx = px - cx;
              const rSq = dx * dx + dySq;
              if (rSq <= tapOuterRSq && rSq >= tapInnerRSq) {
                const idx = rowBase + ix;
                const tapWallZ = Math.max(-hole.depthMm + 0.8, cz);
                if (tapWallZ < heightMap[idx]) {
                  const dz = heightMap[idx] - tapWallZ;
                  heightMap[idx] = tapWallZ;
                  removedVolumeMm3 += dz * cellArea * 0.4;
                  maxDepthCutMm = Math.max(maxDepthCutMm, dz);
                  cutContactX = cx;
                  cutContactY = cy;
                  cutContactZ = cz;
                }
                machinedMask[idx] = 3;
                if (ix < dirtyIxMin) dirtyIxMin = ix;
                if (ix > dirtyIxMax) dirtyIxMax = ix;
                if (iy < dirtyIyMin) dirtyIyMin = iy;
                if (iy > dirtyIyMax) dirtyIyMax = iy;
              }
            }
          }
        }
      } else {
        let removedAnyAtStep = false;
        const stepLat = Math.hypot(cx - prevX, cy - prevY);
        const perpX = stepLat > 0.02 ? -(cy - prevY) / stepLat : 0;
        const perpY = stepLat > 0.02 ? (cx - prevX) / stepLat : 1;
        let projMin = Infinity;
        let projMax = -Infinity;

        for (let iy = iyMin; iy <= iyMax; iy++) {
          const py = iy * GRID_STEP_MM;
          const dy = py - cy;
          const dySq = dy * dy;
          const rowBase = iy * GRID_NX;
          for (let ix = ixMin; ix <= ixMax; ix++) {
            const px = ix * GRID_STEP_MM;
            const dx = px - cx;
            const rSq = dx * dx + dySq;
            if (rSq > toolRSq) continue;

            const idx = rowBase + ix;
            const oldZ = heightMap[idx];
            if (oldZ <= -H + 0.02) continue;

            const offZ = isFlatEndMill ? 0 : getToolBottomOffsetZ(tool, Math.sqrt(rSq));
            const envZ = cz + offZ < -H ? -H : cz + offZ;
            if (envZ < oldZ - 0.005) {
              const dz = oldZ - envZ;
              removedVolumeMm3 += dz * cellArea;
              removedAnyAtStep = true;
              if (dz > maxDepthCutMm) {
                maxDepthCutMm = dz;
                cutContactX = px;
                cutContactY = py;
                cutContactZ = envZ;
              }
              if (dz > maxStepCutDz) maxStepCutDz = dz;
              if (stepLat > 0.02) {
                const proj = dx * perpX + dy * perpY;
                if (proj < projMin) projMin = proj;
                if (proj > projMax) projMax = proj;
              }
              heightMap[idx] = envZ;
              machinedMask[idx] = tool.categoryId === 'foret_helicoidal' ? 2 : 1;
              if (ix < dirtyIxMin) dirtyIxMin = ix;
              if (ix > dirtyIxMax) dirtyIxMax = ix;
              if (iy < dirtyIyMin) dirtyIyMin = iy;
              if (iy > dirtyIyMax) dirtyIyMax = iy;
            }
          }
        }

        if (projMax > projMin) {
          const stepAe = Math.min(tool.diameterMm, projMax - projMin);
          if (stepAe > maxMeasuredAeMm) maxMeasuredAeMm = stepAe;
        }

        if (tool.categoryId === 'foret_helicoidal' && removedAnyAtStep && cz < -0.5) {
          const depthMm = Math.min(H, Math.abs(cz));
          const existing = drilledHoles.find(
            (h) => Math.hypot(h.x - cx, h.y - cy) <= 1.2 && Math.abs(h.diameterMm - tool.diameterMm) < 0.6
          );
          if (existing) {
            existing.depthMm = Math.max(existing.depthMm, depthMm);
          } else {
            drilledHoles.push({
              x: cx,
              y: cy,
              diameterMm: tool.diameterMm,
              depthMm,
              tappedPitchMm: null,
            });
          }
        }
      }
    } else {
      lastSafeX = cx;
      lastSafeY = cy;
      lastSafeZ = cz;
      finalX = cx;
      finalY = cy;
      finalZ = cz;
    }
  }

  if (
    !activeCollision &&
    !spec.supportsLateralCut &&
    Math.hypot(finalX - prevX, finalY - prevY) > 0.3 &&
    maxDepthCutMm > 0.1
  ) {
    collisionWarning = 'Attention : utilisez le mouvement vertical (-Z) pour percer ou tarauder.';
  } else if (!collisionWarning && maxStepCutDz > 0.2 && tool.categoryId !== 'taraud_machine') {
    const aePct =
      maxMeasuredAeMm > 0.2
        ? Math.min(100, (maxMeasuredAeMm / Math.max(1, tool.diameterMm)) * 100)
        : 100;
    const nearApLimit = maxStepCutDz >= toolMaxApMm * 0.78;
    const heavyCombined =
      spec.supportsLateralCut &&
      maxMeasuredAeMm > 0.2 &&
      aePct > mat.recommendedAeMaxPercent &&
      maxStepCutDz >= toolMaxApMm * 0.45;

    if (nearApLimit || heavyCombined) {
      if (mat.id === 'inox_316') {
        collisionWarning = `Avertissement Inox 316L : passe lourde (ap ${maxStepCutDz.toFixed(1)}/${toolMaxApMm.toFixed(1)} mm · ae ${aePct.toFixed(0)}%) — fort écrouissage, réduisez ap ou ae ≤ ${mat.recommendedAeMaxPercent}%.`;
      } else if (mat.id === 'steel_c45') {
        collisionWarning = `Avertissement Acier C45 : passe élevée (ap ${maxStepCutDz.toFixed(1)}/${toolMaxApMm.toFixed(1)} mm · ae ${aePct.toFixed(0)}%) — risque de broutement et usure rapide.`;
      } else if (mat.id === 'alu_2017') {
        collisionWarning = `Avertissement Aluminium 2017A : passe épaisse (ap ${maxStepCutDz.toFixed(1)}/${toolMaxApMm.toFixed(1)} mm · ae ${aePct.toFixed(0)}%) — activez l’arrosage contre le collage.`;
      } else {
        collisionWarning = `Avertissement Laiton : passe importante (ap ${maxStepCutDz.toFixed(1)}/${toolMaxApMm.toFixed(1)} mm · ae ${aePct.toFixed(0)}%) — surveillez le bridage.`;
      }
    }
  }

  return {
    removedVolumeMm3,
    maxDepthCutMm,
    maxLateralCutMm: Math.hypot(finalX - prevX, finalY - prevY),
    cutContactX,
    cutContactY,
    cutContactZ,
    collisionWarning,
    activeCollision,
    finalX,
    finalY,
    finalZ,
    wasBlocked,
    dirtyIxMin,
    dirtyIxMax,
    dirtyIyMin,
    dirtyIyMax,
  };
}

/**
 * Computes milling cutting physics: Vc, feed rate Vf = N * Z * fz, MRR Q, cutting force Fc, power Pc, tool deflection.
 */
export function computeMachiningMetrics(
  stock: StockConfig,
  tool: ActiveToolConfig,
  params: CuttingParams,
  heightMap: Float32Array,
  toolZ: number,
  isCuttingNow: boolean,
  collisionWarning: string | null,
  activeCutApMm: number,
  activeCollision: CollisionInfo | null = null
): MachiningMetrics {
  const mat = MATERIALS[stock.materialId];

  const cuttingSpeedVc = (Math.PI * tool.diameterMm * params.spindleRpm) / 1000;
  const feedRateVfMmMin = params.spindleRpm * tool.flutesCount * params.feedPerToothMm;

  const effectiveApMm = isCuttingNow ? Math.max(0.2, activeCutApMm) : params.axialDepthApMm;
  const effectiveAeMm =
    tool.categoryId === 'foret_helicoidal' || tool.categoryId === 'taraud_machine'
      ? tool.diameterMm
      : (tool.diameterMm * params.radialStepAePercent) / 100;

  // Material removal rate Q (cm³/min) = (ap * ae * Vf) / 1000
  const mrrCm3Min = (effectiveApMm * effectiveAeMm * feedRateVfMmMin) / 1000;

  // Average chip thickness hm ≈ fz * sqrt(ae / D)
  const aeRatio = Math.min(1, Math.max(0.08, effectiveAeMm / tool.diameterMm));
  const hm = Math.max(0.02, params.feedPerToothMm * Math.sqrt(aeRatio));
  const kcAdjusted = mat.specificCuttingForceKc * Math.pow(hm, -0.22);

  // Cutting power Pc (kW) = (Q * kc) / (60 * 1000 * eta)
  const cuttingPowerKw = (mrrCm3Min * kcAdjusted) / (60000 * 0.85);
  const cuttingForceN =
    cuttingSpeedVc > 1 ? (cuttingPowerKw * 60000) / cuttingSpeedVc : 0;

  // Tool cantilever deflection δ = F * L_sortie^3 / (3 * E * I)
  const toolOutMm = Math.max(tool.fluteLengthMm + 2, tool.toolStickoutMm);
  const toolOverhangRatioLD = toolOutMm / tool.diameterMm;
  const toolRadM = (tool.diameterMm / 2) / 1000;
  const momentI = (Math.PI * Math.pow(toolRadM, 4)) / 4;
  const toolYoungPa = (tool.coating === 'hss' ? 210 : 580) * 1e9;
  const toolDeflectionM =
    (cuttingForceN * 0.35 * Math.pow(toolOutMm / 1000, 3)) / (3 * toolYoungPa * momentI);
  const toolDeflectionMm = toolDeflectionM * 1000;

  let stabilityStatus: 'nominal' | 'warning' | 'critical' = 'nominal';
  let stabilityLabel = 'Montage rigide (L/D outil maîtrisé)';
  if (toolOverhangRatioLD > 5.2 || stock.viseClampingHeightMm < 8) {
    stabilityStatus = 'critical';
    stabilityLabel =
      stock.viseClampingHeightMm < 8
        ? 'Critique : prise en mors insuffisante (< 8 mm)'
        : 'Critique : sortie d’outil excessive (L/D > 5,2 — broutement)';
  } else if (toolOverhangRatioLD > 3.8 || toolDeflectionMm > 0.04) {
    stabilityStatus = 'warning';
    stabilityLabel = 'Vigilance : sortie d’outil longue ou effort radial élevé';
  }

  const toolMaxApMm = getToolMaxDepthOfCutMm(tool, stock.materialId);
  const spec = MILLING_TOOLS[tool.categoryId];

  let chipRegimeLabel = 'Copeaux courts bien évacués';
  if (mat.chipType === 'segmented') {
    chipRegimeLabel = 'Copeaux fragmentés courts (Laiton)';
  } else if (params.feedPerToothMm < mat.recommendedFzMin * 0.8) {
    chipRegimeLabel = 'Talonnage : avance par dent fz trop faible (frottement)';
  } else if (cuttingSpeedVc > mat.recommendedVcMax * 1.25 && !params.coolantOn) {
    chipRegimeLabel = 'Échauffement excessif (copeaux bleutés — activer arrosage)';
  } else if (params.axialDepthApMm >= toolMaxApMm * 0.85) {
    chipRegimeLabel = 'Copeaux épais d’ébauche à plein couple';
  }

  // Material-adapted pass warning evaluation
  let passAlert: MachiningMetrics['passAlert'] = {
    level: 'nominal',
    message: `Passe adaptée à ${mat.name} (ap ≤ ${toolMaxApMm.toFixed(1)} mm · ae conseillé ≤ ${mat.recommendedAeMaxPercent}%).`,
  };
  if (params.axialDepthApMm > toolMaxApMm + 0.05) {
    passAlert = {
      level: 'critical',
      message: `Passe axiale excessive pour ${mat.name} : ap réglée à ${params.axialDepthApMm.toFixed(1)} mm > max ${toolMaxApMm.toFixed(1)} mm.`,
    };
  } else if (cuttingPowerKw > mat.maxSafePowerKw * 1.15) {
    passAlert = {
      level: 'critical',
      message: `Puissance de coupe excessive (${cuttingPowerKw.toFixed(2)} kW > ${mat.maxSafePowerKw.toFixed(1)} kW sur ${mat.name}) — réduisez ap, ae ou Vf.`,
    };
  } else if (
    spec.supportsLateralCut &&
    params.radialStepAePercent > mat.recommendedAeMaxPercent &&
    params.axialDepthApMm >= toolMaxApMm * 0.5
  ) {
    passAlert = {
      level: 'warning',
      message: `Engagement radial ae = ${params.radialStepAePercent}% élevé pour ${mat.name} (conseillé ≤ ${mat.recommendedAeMaxPercent}% à ap = ${params.axialDepthApMm.toFixed(1)} mm).`,
    };
  } else if (params.axialDepthApMm >= toolMaxApMm * 0.85) {
    passAlert = {
      level: 'warning',
      message: `Passe axiale proche de la limite sur ${mat.name} (${params.axialDepthApMm.toFixed(1)} / ${toolMaxApMm.toFixed(1)} mm) — préférez deux passes.`,
    };
  } else if (params.feedPerToothMm > mat.recommendedFzMax * 1.25) {
    passAlert = {
      level: 'warning',
      message: `Avance par dent fz = ${params.feedPerToothMm.toFixed(2)} mm excessive pour ${mat.name} (plage ${mat.recommendedFzMin}–${mat.recommendedFzMax}).`,
    };
  } else if (cuttingSpeedVc > mat.recommendedVcMax * 1.25 && !params.coolantOn) {
    passAlert = {
      level: 'warning',
      message: `Vc = ${cuttingSpeedVc.toFixed(0)} m/min élevée à sec sur ${mat.name} — activez l’arrosage ou baissez N.`,
    };
  }

  // Compute total removed volume from heightmap (fast row-base loop)
  const nx = Math.min(GRID_NX - 1, Math.floor(stock.lengthXMm / GRID_STEP_MM));
  const ny = Math.min(GRID_NY - 1, Math.floor(stock.widthYMm / GRID_STEP_MM));
  const cellArea = GRID_STEP_MM * GRID_STEP_MM;
  const maxH = stock.heightZMm;
  const initialVolMm3 = stock.lengthXMm * stock.widthYMm * maxH;
  let removedMm3 = 0;

  for (let iy = 0; iy < ny; iy++) {
    const rowBase = iy * GRID_NX;
    for (let ix = 0; ix < nx; ix++) {
      const zVal = heightMap[rowBase + ix];
      if (zVal < 0) {
        const d = -zVal;
        removedMm3 += (d > maxH ? maxH : d) * cellArea;
      }
    }
  }

  const totalRemovedCm3 = removedMm3 / 1000;
  const totalRemovedGrams = (removedMm3 / 1e9) * mat.densityKgM3 * 1000;
  const removedPercent = initialVolMm3 > 0 ? Math.min(100, (removedMm3 / initialVolMm3) * 100) : 0;

  void toolZ;

  return {
    cuttingSpeedVc,
    feedRateVfMmMin,
    effectiveApMm,
    effectiveAeMm,
    mrrCm3Min,
    cuttingForceN,
    cuttingPowerKw,
    toolOverhangRatioLD,
    toolDeflectionMm,
    stabilityStatus,
    stabilityLabel,
    chipRegimeLabel,
    totalRemovedCm3,
    totalRemovedGrams,
    removedPercent,
    isCuttingNow,
    collisionWarning,
    activeCollision,
    toolMaxApMm,
    passAlert,
  };
}

/**
 * Spawns 3D milling chips ejected radially off the spinning flutes.
 */
export function spawnChipsFromCut(
  nextIdRef: { current: number },
  xMm: number,
  yMm: number,
  zMm: number,
  removedVolumeMm3: number,
  stock: StockConfig,
  tool: ActiveToolConfig,
  params: CuttingParams
): ChipParticle[] {
  const mat = MATERIALS[stock.materialId];
  const vc = (Math.PI * tool.diameterMm * params.spindleRpm) / 1000;
  const heatRatio = Math.min(1.4, vc / mat.recommendedVcMax);

  const count = Math.min(8, Math.max(1, Math.round(removedVolumeMm3 / 7)));
  const particles: ChipParticle[] = [];

  for (let i = 0; i < count; i++) {
    const shape: ChipParticle['shape'] =
      mat.chipType === 'segmented'
        ? 'fragment'
        : params.feedPerToothMm < 0.05
        ? 'ribbon'
        : 'spiral';

    let color = mat.chipBaseColor;
    if (mat.sparkProne && !params.coolantOn) {
      if (heatRatio > 1.15) color = '#60a5fa';
      else if (heatRatio > 0.85) color = '#fbbf24';
    }

    const theta = Math.random() * Math.PI * 2;
    const speed = 28 + Math.random() * 64;
    particles.push({
      id: nextIdRef.current++,
      x: xMm + (Math.random() - 0.5) * (tool.diameterMm * 0.45),
      y: yMm + (Math.random() - 0.5) * (tool.diameterMm * 0.45),
      z: zMm + 0.8,
      vx: Math.cos(theta) * speed,
      vy: Math.sin(theta) * speed,
      vz: 24 + Math.random() * 48, // ejected upward and outward from flutes before falling
      angle: Math.random() * Math.PI * 2,
      angularVel: (Math.random() - 0.5) * 18,
      size: shape === 'fragment' ? 1.3 + Math.random() : 2.1 + Math.random() * 1.8,
      curlRadius: 1.4 + Math.random() * 1.8,
      shape,
      color,
      alpha: 1,
      settled: false,
      age: 0,
    });

    if (mat.sparkProne && !params.coolantOn && heatRatio > 1.0 && Math.random() < 0.35) {
      const sTheta = Math.random() * Math.PI * 2;
      particles.push({
        id: nextIdRef.current++,
        x: xMm,
        y: yMm,
        z: zMm + 0.6,
        vx: Math.cos(sTheta) * (65 + Math.random() * 65),
        vy: Math.sin(sTheta) * (65 + Math.random() * 65),
        vz: 35 + Math.random() * 55,
        angle: 0,
        angularVel: 0,
        size: 1.1,
        curlRadius: 1,
        shape: 'spark',
        color: '#fb923c',
        alpha: 1,
        settled: false,
        age: 0,
      });
    }
  }

  return particles;
}
