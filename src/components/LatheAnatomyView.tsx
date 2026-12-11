import React, { useState } from 'react';
import { ArrowRight, Compass, RotateCw } from 'lucide-react';
import { MILL_ANATOMY_PARTS } from '../data/latheData';

interface LatheAnatomyViewProps {
  onOpenSimulatorWithPins: (partId: string) => void;
}

export const LatheAnatomyView: React.FC<LatheAnatomyViewProps> = ({
  onOpenSimulatorWithPins,
}) => {
  const [selectedId, setSelectedId] = useState<string>(MILL_ANATOMY_PARTS[0].id);
  const selectedPart =
    MILL_ANATOMY_PARTS.find((p) => p.id === selectedId) ?? MILL_ANATOMY_PARTS[0];

  return (
    <div className="space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div className="max-w-2xl">
          <p className="text-xs font-medium text-sky-700 mb-1">
            Découverte mécanique · Cinématique 3 axes
          </p>
          <h1 className="text-2xl sm:text-3xl font-semibold text-slate-900 tracking-tight text-balance">
            Fonctionnement et anatomie d’une fraiseuse 3 axes
          </h1>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            Contrairement au tour, c’est l’outil coupant qui tourne dans la broche verticale (axe Z), tandis que la pièce bridée dans l’étau se déplace horizontalement selon les axes X (gauche-droite) et Y (avant-arrière).
          </p>
        </div>
        <button
          onClick={() => onOpenSimulatorWithPins(selectedPart.id)}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-sky-600 text-white text-sm font-medium hover:bg-sky-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <span>Voir sur la fraiseuse en direct</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>

      {/* Interactive Split: Schematic Map + Detailed Organ Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-slate-950 p-4 sm:p-5">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-3">
            <span>Cliquez sur un numéro pour inspecter l’organe</span>
            <span className="font-mono text-slate-300">
              X : Gauche-Droite · Y : Avant-Arrière · Z : Vertical
            </span>
          </div>

          <svg
            viewBox="0 0 760 380"
            className="w-full h-auto rounded-lg bg-slate-900/80 border border-slate-800"
            role="img"
            aria-label="Schéma interactif des organes d'une fraiseuse 3 axes verticale"
          >
            <defs>
              <pattern id="millGrid" width="24" height="24" patternUnits="userSpaceOnUse">
                <path
                  d="M 24 0 L 0 0 0 24"
                  fill="none"
                  stroke="rgba(148,163,184,0.07)"
                  strokeWidth="1"
                />
              </pattern>
            </defs>
            <rect width="760" height="380" fill="url(#millGrid)" />

            {/* Machine Base & Y Saddle */}
            <rect x="90" y="302" width="580" height="44" rx="4" fill="#1e293b" stroke="#475569" />
            <rect x="210" y="274" width="340" height="28" rx="3" fill="#334155" stroke="#64748b" />

            {/* Vertical Column & Bridge (Z Axis) */}
            <rect x="132" y="42" width="66" height="260" rx="4" fill="#1e293b" stroke="#64748b" />
            <rect x="562" y="42" width="66" height="260" rx="4" fill="#1e293b" stroke="#64748b" />
            <rect x="132" y="42" width="496" height="48" rx="4" fill="#334155" stroke="#64748b" />

            {/* X-Carriage & Vertical Spindle Head */}
            <rect x="330" y="54" width="100" height="62" rx="3" fill="#475569" stroke="#94a3b8" />
            <rect x="352" y="116" width="56" height="46" rx="3" fill="#1e293b" stroke="#94a3b8" />
            {/* ER32 Collet Chuck + Milling Cutter */}
            <polygon points="366,162 394,162 390,180 370,180" fill="#94a3b8" stroke="#cbd5e1" />
            <rect x="374" y="180" width="12" height="34" fill="#eab308" stroke="#fef08a" />

            {/* Spindle rotation arc */}
            <path
              d="M 358 192 A 22 8 0 1 0 402 192"
              fill="none"
              stroke="#38bdf8"
              strokeWidth="1.8"
              strokeDasharray="4 2"
            />
            <text x="415" y="196" fill="#7dd3fc" fontSize="10" fontFamily="IBM Plex Mono, monospace">
              N (tr/min)
            </text>

            {/* T-Slot Table (X Axis) */}
            <rect x="200" y="246" width="360" height="28" rx="2" fill="#94a3b8" stroke="#cbd5e1" />
            {/* Vise */}
            <rect x="275" y="220" width="210" height="26" rx="2" fill="#334155" stroke="#64748b" />
            {/* Prismatic Workpiece */}
            <rect x="315" y="196" width="130" height="32" fill="#64748b" stroke="#e2e8f0" />
            <rect x="355" y="196" width="50" height="12" fill="#cbd5e1" />

            {/* 3-Axis Arrows: Z vertical, X left-right, Y front-back */}
            {/* Z Vertical */}
            <line x1="470" y1="168" x2="470" y2="114" stroke="#38bdf8" strokeWidth="2.2" />
            <polygon points="470,110 465,120 475,120" fill="#38bdf8" />
            <text x="480" y="128" fill="#7dd3fc" fontSize="11" fontFamily="IBM Plex Mono, monospace">
              +Z (Vertical)
            </text>

            {/* X Left-Right */}
            <line x1="470" y1="168" x2="532" y2="168" stroke="#f43f5e" strokeWidth="2.2" />
            <polygon points="536,168 526,163 526,173" fill="#f43f5e" />
            <text x="478" y="182" fill="#fda4af" fontSize="11" fontFamily="IBM Plex Mono, monospace">
              +X (Gauche ↔ Droite)
            </text>

            {/* Y Front-Back (isometric oblique) */}
            <line x1="470" y1="168" x2="504" y2="140" stroke="#10b981" strokeWidth="2.2" />
            <polygon points="508,137 498,140 503,147" fill="#10b981" />
            <text x="510" y="144" fill="#6ee7b7" fontSize="11" fontFamily="IBM Plex Mono, monospace">
              +Y (Avant ↔ Arrière)
            </text>

            {/* Clickable Hotspot Markers */}
            {[
              { id: 'column', num: '01', x: 165, y: 150 },
              { id: 'spindle_head', num: '02', x: 380, y: 138 },
              { id: 'tool_holder', num: '03', x: 380, y: 174 },
              { id: 'workpiece', num: '04', x: 380, y: 212 },
              { id: 'vise', num: '05', x: 292, y: 232 },
              { id: 'table_x', num: '06', x: 500, y: 260 },
              { id: 'saddle_y', num: '07', x: 380, y: 324 },
            ].map((pin) => {
              const active = selectedId === pin.id;
              return (
                <g
                  key={pin.id}
                  onClick={() => setSelectedId(pin.id)}
                  className="cursor-pointer"
                  role="button"
                  tabIndex={0}
                  aria-label={`Inspecter ${pin.num}`}
                >
                  <circle
                    cx={pin.x}
                    cy={pin.y}
                    r={active ? 15 : 13}
                    fill={active ? '#0284c7' : '#0f172a'}
                    stroke={active ? '#bae6fd' : '#38bdf8'}
                    strokeWidth={active ? 2.5 : 1.5}
                  />
                  <text
                    x={pin.x}
                    y={pin.y + 4}
                    fill="#ffffff"
                    fontSize="11"
                    fontWeight="600"
                    textAnchor="middle"
                    fontFamily="IBM Plex Mono, monospace"
                  >
                    {pin.num}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Right: Selected Organ Detail + Selector List */}
        <div className="lg:col-span-5 space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center gap-2 text-xs text-slate-500 mb-1">
              <span className="font-mono font-semibold text-sky-700">{selectedPart.number}</span>
              <span aria-hidden="true">·</span>
              <span>{selectedPart.subtitle}</span>
            </div>
            <h2 className="text-xl font-semibold text-slate-900">{selectedPart.title}</h2>
            <p className="mt-3 text-sm text-slate-700 leading-relaxed">{selectedPart.role}</p>

            <div className="mt-4 pt-4 border-t border-slate-100 space-y-3 text-sm">
              <div className="flex items-start gap-2.5">
                <RotateCw className="w-4 h-4 text-sky-600 mt-0.5 shrink-0" />
                <div>
                  <span className="font-medium text-slate-900">Cinématique : </span>
                  <span className="text-slate-600">{selectedPart.kinematics}</span>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <Compass className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
                <div>
                  <span className="font-medium text-slate-900">Règle atelier : </span>
                  <span className="text-slate-600">{selectedPart.tip}</span>
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
            {MILL_ANATOMY_PARTS.map((part) => {
              const active = part.id === selectedId;
              return (
                <button
                  key={part.id}
                  onClick={() => setSelectedId(part.id)}
                  className={`w-full text-left px-4 py-2.5 flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                    active ? 'bg-sky-50 text-sky-900' : 'hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={`font-mono text-xs font-semibold ${
                        active ? 'text-sky-700' : 'text-slate-400'
                      }`}
                    >
                      {part.number}
                    </span>
                    <span className="text-sm font-medium truncate">{part.title}</span>
                  </div>
                  <span className="text-xs text-slate-400 whitespace-nowrap shrink-0">
                    {part.subtitle}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
