import React from 'react';
import { CUTTER_PROFILES, MILLING_TOOLS, TAP_SPECS } from '../data/latheData';
import { getToolBottomOffsetZ, getToolMaxDepthOfCutMm } from '../engine/cuttingEngine';
import { ActiveToolConfig } from '../types/lathe';

interface ToolGeometryPreviewProps {
  tool: ActiveToolConfig;
  compact?: boolean;
}

export const ToolGeometryPreview: React.FC<ToolGeometryPreviewProps> = ({
  tool,
  compact = false,
}) => {
  const spec = MILLING_TOOLS[tool.categoryId];
  const profileSpec = CUTTER_PROFILES[spec.profileCode];
  const apMax = getToolMaxDepthOfCutMm(tool);

  const cx = 105;
  const tipY = 74;
  const maxVisualHalfW = compact ? 36 : 44;
  const toolR = tool.diameterMm / 2;
  const scale = Math.min(3.4, maxVisualHalfW / Math.max(4, toolR));
  const halfW = toolR * scale;
  const bodyH = Math.min(36, Math.max(16, tool.fluteLengthMm * scale * 0.55));
  const stickoutH = Math.min(54, Math.max(bodyH + 5, tool.toolStickoutMm * scale * 0.55));
  const shankHalfW = Math.max(halfW, (spec.shankDiameterMm / 2) * scale);

  const cutterFill =
    tool.coating === 'carbide_tin'
      ? '#eab308'
      : tool.coating === 'carbide_tialn'
      ? '#7c3aed'
      : '#cbd5e1';

  // Sample bottom profile symmetrically from -toolR to +toolR
  const pts: string[] = [];
  const samples = 18;
  for (let i = -samples; i <= samples; i++) {
    const rSigned = (i / samples) * toolR;
    const offZ = getToolBottomOffsetZ(tool, Math.abs(rSigned));
    const px = cx + rSigned * scale;
    const py = tipY - offZ * scale;
    pts.push(`${px.toFixed(1)},${py.toFixed(1)}`);
  }
  pts.push(`${(cx + halfW).toFixed(1)},${(tipY - bodyH).toFixed(1)}`);
  pts.push(`${(cx - halfW).toFixed(1)},${(tipY - bodyH).toFixed(1)}`);

  const tapInfo = tool.categoryId === 'taraud_machine' ? TAP_SPECS[tool.diameterMm] : null;

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-950 p-3 text-slate-100">
      <div className="flex items-center justify-between gap-2 mb-1.5 text-xs">
        <span className="font-medium text-slate-200 truncate">{spec.name}</span>
        <span className="font-mono text-slate-400 whitespace-nowrap shrink-0">
          {tapInfo ? tapInfo.label : `${profileSpec.isoLabel} · Ø${Number(tool.diameterMm.toFixed(1))}`}
        </span>
      </div>
      <svg
        viewBox="0 0 210 112"
        className="w-full h-28 block rounded bg-slate-900/70"
        role="img"
        aria-label={`Profil géométrique de ${spec.name}`}
      >
        {/* Workpiece top surface Z = 0 */}
        <rect x="10" y={tipY - 6} width="190" height="22" fill="#334155" opacity="0.55" />
        <line
          x1="10"
          y1={tipY - 6}
          x2="200"
          y2={tipY - 6}
          stroke="#38bdf8"
          strokeDasharray="4 3"
          strokeWidth="1"
          opacity="0.6"
        />

        {/* Spindle axis centerline */}
        <line
          x1={cx}
          y1="6"
          x2={cx}
          y2="86"
          stroke="#94a3b8"
          strokeDasharray="5 3 2 3"
          strokeWidth="1"
          opacity="0.5"
        />

        {/* ER32 Collet Chuck Holder */}
        <polygon
          points={`${cx - Math.max(shankHalfW * 0.9, 14)},4 ${cx + Math.max(shankHalfW * 0.9, 14)},4 ${
            cx + Math.max(shankHalfW * 0.72, 11)
          },${tipY - stickoutH} ${cx - Math.max(shankHalfW * 0.72, 11)},${tipY - stickoutH}`}
          fill="#475569"
          stroke="#94a3b8"
          strokeWidth="1"
        />

        {/* Smooth tool shank between flutes and ER32 holder */}
        <polygon
          points={`${cx - halfW},${tipY - bodyH} ${cx + halfW},${tipY - bodyH} ${
            cx + (tool.categoryId === 'fraise_surfacer' ? halfW * 0.65 : shankHalfW)
          },${tipY - stickoutH} ${
            cx - (tool.categoryId === 'fraise_surfacer' ? halfW * 0.65 : shankHalfW)
          },${tipY - stickoutH}`}
          fill="#94a3b8"
          stroke="#cbd5e1"
          strokeWidth="0.9"
        />

        {/* Tool cutting body */}
        <polygon
          points={pts.join(' ')}
          fill={cutterFill}
          stroke="#fef08a"
          strokeWidth="1.3"
        />

        {/* Visual right-hand helical flute lines (bottom-left -> top-right) */}
        {tool.categoryId !== 'taraud_machine' ? (
          <>
            <line
              x1={cx - halfW * 0.58}
              y1={tipY - 4}
              x2={cx - halfW * 0.12}
              y2={tipY - bodyH + 3}
              stroke="#0f172a"
              strokeWidth="1.4"
              opacity="0.68"
            />
            <line
              x1={cx + halfW * 0.12}
              y1={tipY - 4}
              x2={cx + halfW * 0.58}
              y2={tipY - bodyH + 3}
              stroke="#0f172a"
              strokeWidth="1.4"
              opacity="0.68"
            />
          </>
        ) : (
          [0, 1, 2, 3, 4].map((idx) => {
            const ty = tipY - 7 - idx * 4.5;
            return (
              <line
                key={idx}
                x1={cx - halfW}
                y1={ty}
                x2={cx + halfW}
                y2={ty - 1.5}
                stroke="#0f172a"
                strokeWidth="1.2"
                opacity="0.7"
              />
            );
          })
        )}

        {/* Direction arrows */}
        {spec.supportsLateralCut ? (
          <>
            <line x1="22" y1="38" x2="50" y2="38" stroke="#38bdf8" strokeWidth="1.4" />
            <polygon points="50,38 44,35 44,41" fill="#38bdf8" />
            <text x="16" y="31" fill="#7dd3fc" fontSize="8" fontFamily="IBM Plex Mono, monospace">
              X / Y
            </text>
          </>
        ) : (
          <>
            <line x1="34" y1="24" x2="34" y2="52" stroke="#38bdf8" strokeWidth="1.4" />
            <polygon points="34,52 31,46 37,46" fill="#38bdf8" />
            <text x="14" y="20" fill="#7dd3fc" fontSize="8" fontFamily="IBM Plex Mono, monospace">
              Plongée -Z
            </text>
          </>
        )}

        {/* Tip marker */}
        <circle cx={cx} cy={tipY} r="2.6" fill="#f97316" />

        {/* Annotations */}
        <text x="8" y="103" fill="#cbd5e1" fontSize="8" fontFamily="IBM Plex Mono, monospace">
          Ø{Number(tool.diameterMm.toFixed(1))} · Z={tool.flutesCount} · Gouj. {tool.fluteLengthMm} mm · Sortie {tool.toolStickoutMm} mm · ap≤{apMax.toFixed(1)}
        </text>
      </svg>
    </div>
  );
};
