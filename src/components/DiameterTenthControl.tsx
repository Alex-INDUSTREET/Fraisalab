import React, { useEffect, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { MILLING_TOOLS, TAP_SPECS } from '../data/latheData';
import { formatDiameterMm } from '../engine/gcodeEngine';
import { ToolCategoryId } from '../types/lathe';

interface DiameterTenthControlProps {
  categoryId: ToolCategoryId;
  diameterMm: number;
  threadPitchMm?: number;
  onChangeDiameter: (nextDiameterMm: number, nextThreadPitchMm?: number) => void;
  onChangeThreadPitch?: (nextPitchMm: number) => void;
}

const CATEGORY_DIAMETER_BOUNDS: Record<ToolCategoryId, { min: number; max: number }> = {
  fraise_surfacer: { min: 20.0, max: 80.0 },
  fraise_cylindrique: { min: 1.0, max: 32.0 },
  fraise_hemispherique: { min: 1.0, max: 25.0 },
  fraise_chanfrein: { min: 3.0, max: 25.0 },
  foret_helicoidal: { min: 1.0, max: 25.0 },
  taraud_machine: { min: 2.0, max: 24.0 },
};

export function clampDiameterTenth(val: number, categoryId: ToolCategoryId): number {
  const { min, max } = CATEGORY_DIAMETER_BOUNDS[categoryId];
  const clamped = Math.max(min, Math.min(max, val));
  return Math.round(clamped * 10) / 10;
}

export const DiameterTenthControl: React.FC<DiameterTenthControlProps> = ({
  categoryId,
  diameterMm,
  threadPitchMm = 1.5,
  onChangeDiameter,
  onChangeThreadPitch,
}) => {
  const spec = MILLING_TOOLS[categoryId];
  const bounds = CATEGORY_DIAMETER_BOUNDS[categoryId];
  const [inputText, setInputText] = useState<string>(diameterMm.toFixed(1));

  useEffect(() => {
    setInputText((Math.round(diameterMm * 10) / 10).toFixed(1));
  }, [diameterMm]);

  const applyDiameter = (raw: number) => {
    if (!Number.isFinite(raw)) return;
    const nextD = clampDiameterTenth(raw, categoryId);
    const tapPreset = categoryId === 'taraud_machine' ? TAP_SPECS[nextD] : undefined;
    onChangeDiameter(nextD, tapPreset?.pitchMm);
  };

  const commitTextInput = () => {
    const normalized = inputText.replace(',', '.').trim();
    const parsed = parseFloat(normalized);
    if (!Number.isFinite(parsed)) {
      setInputText((Math.round(diameterMm * 10) / 10).toFixed(1));
      return;
    }
    const nextD = clampDiameterTenth(parsed, categoryId);
    setInputText(nextD.toFixed(1));
    applyDiameter(nextD);
  };

  const stepDiameter = (delta: number) => {
    applyDiameter(Math.round((diameterMm + delta) * 10) / 10);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 text-xs">
        <label className="font-semibold text-slate-800">
          {categoryId === 'taraud_machine'
            ? 'Diamètre nominal M (pas 0,1 mm)'
            : 'Diamètre de l’outil D (pas 0,1 mm)'}
        </label>
        <span className="font-mono font-semibold text-sky-700">
          {categoryId === 'taraud_machine'
            ? `M${formatDiameterMm(diameterMm)}`
            : `Ø ${diameterMm.toFixed(1)} mm`}
        </span>
      </div>

      {/* Exact 0.1 mm stepper + numeric entry */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => stepDiameter(-0.1)}
          disabled={diameterMm <= bounds.min + 0.01}
          title="Réduire de 0,1 mm"
          className="inline-flex items-center gap-0.5 px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-[11px] font-mono font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer shrink-0"
        >
          <Minus className="w-3 h-3" />
          <span>0,1</span>
        </button>

        <div className="relative flex-1 min-w-0">
          <input
            type="number"
            min={bounds.min}
            max={bounds.max}
            step={0.1}
            value={inputText}
            onChange={(e) => {
              const raw = e.target.value;
              setInputText(raw);
              const parsed = parseFloat(raw.replace(',', '.'));
              if (Number.isFinite(parsed) && parsed >= bounds.min && parsed <= bounds.max) {
                applyDiameter(parsed);
              }
            }}
            onBlur={commitTextInput}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                commitTextInput();
              }
            }}
            aria-label="Diamètre en millimètres au dixième"
            className="w-full px-2.5 py-1.5 pr-9 rounded-lg border border-slate-200 bg-white font-mono text-xs font-semibold text-slate-900 focus:outline-none focus:border-sky-500"
          />
          <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-mono text-slate-400">
            mm
          </span>
        </div>

        <button
          type="button"
          onClick={() => stepDiameter(0.1)}
          disabled={diameterMm >= bounds.max - 0.01}
          title="Augmenter de 0,1 mm"
          className="inline-flex items-center gap-0.5 px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-[11px] font-mono font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer shrink-0"
        >
          <Plus className="w-3 h-3" />
          <span>0,1</span>
        </button>
      </div>

      {/* Precision 0.1 mm slider */}
      <div>
        <input
          type="range"
          min={bounds.min}
          max={bounds.max}
          step={0.1}
          value={clampDiameterTenth(diameterMm, categoryId)}
          onChange={(e) => applyDiameter(parseFloat(e.target.value))}
          aria-label="Curseur diamètre par 0,1 mm"
          className="w-full precision-slider"
        />
        <div className="flex justify-between text-[10px] font-mono text-slate-400 mt-0.5">
          <span>Ø {bounds.min.toFixed(1)} mm</span>
          <span>Pas 0,1 mm</span>
          <span>Ø {bounds.max.toFixed(1)} mm</span>
        </div>
      </div>

      {/* Standard ISO quick presets */}
      <div className="flex flex-wrap items-center gap-1">
        <span className="text-[10px] text-slate-500 mr-0.5">ISO :</span>
        {spec.allowedDiametersMm.map((d) => {
          const active = Math.abs(diameterMm - d) < 0.05;
          const tapSpec = TAP_SPECS[d];
          return (
            <button
              key={d}
              type="button"
              onClick={() => applyDiameter(d)}
              className={`px-2 py-1 rounded-md border text-[11px] font-mono font-medium transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {categoryId === 'taraud_machine' && tapSpec
                ? `M${d} (Ø${tapSpec.pilotDrillMm.toFixed(1)})`
                : `Ø ${formatDiameterMm(d)}`}
            </button>
          );
        })}
      </div>

      {/* Pitch control for machine taps */}
      {categoryId === 'taraud_machine' && onChangeThreadPitch && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px]">
          <span className="text-slate-600">
            Pas P :{' '}
            <strong className="font-mono text-slate-900">
              {threadPitchMm.toFixed(2)} mm
            </strong>{' '}
            · Avant-trou{' '}
            <strong className="font-mono text-sky-700">
              Ø {Math.max(0.5, diameterMm - threadPitchMm).toFixed(1)}
            </strong>
          </span>
          <select
            aria-label="Pas du taraud"
            value={threadPitchMm}
            onChange={(e) => onChangeThreadPitch(parseFloat(e.target.value))}
            className="px-1.5 py-0.5 rounded border border-slate-200 bg-white font-mono text-[11px] text-slate-800 cursor-pointer"
          >
            {[0.5, 0.75, 0.8, 1.0, 1.25, 1.5, 1.75, 2.0, 2.5].map((p) => (
              <option key={p} value={p}>
                P {p.toFixed(2)}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
};
