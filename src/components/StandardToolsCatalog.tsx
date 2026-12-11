import React, { useState } from 'react';
import { ArrowRight, Check, Plus } from 'lucide-react';
import {
  CUTTER_PROFILES,
  MILLING_TOOLS,
  TAP_SPECS,
  TOOL_LIST,
} from '../data/latheData';
import { getToolMaxDepthOfCutMm } from '../engine/cuttingEngine';
import { formatDiameterMm } from '../engine/gcodeEngine';
import {
  ActiveToolConfig,
  CutterProfileCode,
  IsoToolPreset,
  ToolCategoryId,
} from '../types/lathe';
import { DiameterTenthControl } from './DiameterTenthControl';
import { ToolGeometryPreview } from './ToolGeometryPreview';
import { getNextAvailableSlot } from './ToolMagazinePanel';

interface StandardToolsCatalogProps {
  activeTool: ActiveToolConfig;
  onEquipTool: (tool: ActiveToolConfig) => void;
  toolMagazine?: Record<number, IsoToolPreset>;
  onSaveToMagazine?: (tNumber: number, tool: ActiveToolConfig) => void;
}

export const StandardToolsCatalog: React.FC<StandardToolsCatalogProps> = ({
  activeTool,
  onEquipTool,
  toolMagazine,
  onSaveToMagazine,
}) => {
  const [inspectCategoryId, setInspectCategoryId] = useState<ToolCategoryId>(activeTool.categoryId);
  const spec = MILLING_TOOLS[inspectCategoryId];

  const [previewDiameter, setPreviewDiameter] = useState<number>(
    activeTool.categoryId === inspectCategoryId
      ? Math.round(activeTool.diameterMm * 10) / 10
      : spec.defaultDiameterMm
  );
  const [previewPitch, setPreviewPitch] = useState<number>(
    activeTool.categoryId === 'taraud_machine'
      ? activeTool.threadPitchMm
      : (TAP_SPECS[spec.defaultDiameterMm]?.pitchMm ?? 1.5)
  );
  const [previewFlutes, setPreviewFlutes] = useState<number>(
    spec.allowedFlutes.includes(activeTool.flutesCount)
      ? activeTool.flutesCount
      : spec.defaultFlutes
  );
  const [previewTipAngle, setPreviewTipAngle] = useState<number>(
    spec.allowedTipAnglesDeg.includes(activeTool.tipAngleDeg)
      ? activeTool.tipAngleDeg
      : spec.defaultTipAngleDeg
  );
  const [savedSlotNotice, setSavedSlotNotice] = useState<string | null>(null);

  const handleSelectCategory = (id: ToolCategoryId) => {
    const nextSpec = MILLING_TOOLS[id];
    setInspectCategoryId(id);
    setPreviewDiameter(nextSpec.defaultDiameterMm);
    setPreviewPitch(TAP_SPECS[nextSpec.defaultDiameterMm]?.pitchMm ?? 1.5);
    setPreviewFlutes(nextSpec.defaultFlutes);
    setPreviewTipAngle(nextSpec.defaultTipAngleDeg);
  };

  const previewToolConfig: ActiveToolConfig = {
    categoryId: inspectCategoryId,
    diameterMm: Math.round(previewDiameter * 10) / 10,
    flutesCount: previewFlutes,
    tipAngleDeg: previewTipAngle,
    threadPitchMm: inspectCategoryId === 'taraud_machine' ? previewPitch : 1.5,
    fluteLengthMm: spec.usefulCutLengthMm,
    toolStickoutMm: spec.defaultStickoutMm,
    coating: 'carbide_tialn',
  };

  const nextSlot = toolMagazine ? getNextAvailableSlot(toolMagazine) : 13;

  return (
    <div className="space-y-8">
      <div className="border-b border-slate-200 pb-5 max-w-3xl">
        <p className="text-xs font-medium text-sky-700 mb-1">
          Outillage de fraisage 3 axes · Fraises, forets &amp; tarauds
        </p>
        <h1 className="text-2xl sm:text-3xl font-semibold text-slate-900 tracking-tight text-balance">
          Outils coupants rotatifs standards
        </h1>
        <p className="mt-2 text-sm text-slate-600 leading-relaxed">
          En fraisage, chaque géométrie répond à une opération précise : les fraises taillent latéralement (X/Y) et en bout, tandis que les forets et tarauds travaillent exclusivement en plongée axiale (-Z).
        </p>
      </div>

      {/* 6 Standard Tools List + Live Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-5 space-y-2.5">
          {TOOL_LIST.map((tool) => {
            const isSelected = tool.id === inspectCategoryId;
            const isEquipped = tool.id === activeTool.categoryId;
            return (
              <button
                key={tool.id}
                onClick={() => handleSelectCategory(tool.id)}
                className={`w-full text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                  isSelected
                    ? 'border-sky-600 bg-sky-50/70'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs text-slate-500 mb-1">
                  <span className="font-mono">{tool.isoCode}</span>
                  {isEquipped && (
                    <span className="font-medium text-sky-700 flex items-center gap-1">
                      <Check className="w-3.5 h-3.5" /> Monté en broche
                    </span>
                  )}
                </div>
                <div className="font-semibold text-slate-900 text-base">{tool.name}</div>
                <div className="text-xs text-slate-600 mt-0.5">{tool.shortRole}</div>
              </button>
            );
          })}
        </div>

        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="text-xs font-mono text-slate-500">{spec.isoCode}</div>
              <h2 className="text-xl font-semibold text-slate-900">{spec.name}</h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {onSaveToMagazine && (
                <button
                  type="button"
                  onClick={() => {
                    onSaveToMagazine(nextSlot, previewToolConfig);
                    setSavedSlotNotice(`Ajouté en T${String(nextSlot).padStart(2, '0')}`);
                    window.setTimeout(() => setSavedSlotNotice(null), 2200);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-slate-800 text-sm font-medium hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {savedSlotNotice ? (
                    <>
                      <Check className="w-4 h-4 text-emerald-600" />
                      <span>{savedSlotNotice}</span>
                    </>
                  ) : (
                    <>
                      <Plus className="w-4 h-4" />
                      <span>Magasin (T{String(nextSlot).padStart(2, '0')})</span>
                    </>
                  )}
                </button>
              )}
              <button
                onClick={() => onEquipTool(previewToolConfig)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 text-white text-sm font-medium hover:bg-sky-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Monter dans la broche</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <p className="text-sm text-slate-700 leading-relaxed">{spec.description}</p>

          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2">
            <span>
              Passe max ap :{' '}
              <strong className="font-mono text-slate-900">
                {getToolMaxDepthOfCutMm(previewToolConfig).toFixed(1)} mm
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Diamètre :{' '}
              <strong className="font-mono text-slate-900">
                Ø {formatDiameterMm(previewDiameter)} mm
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Dents : <strong className="font-mono text-slate-900">Z = {previewFlutes}</strong>
            </span>
          </div>

          <ToolGeometryPreview tool={previewToolConfig} />

          {/* Interactive Diameter (0.1 mm), Flutes & Angle testers */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 items-start">
            <DiameterTenthControl
              categoryId={inspectCategoryId}
              diameterMm={previewDiameter}
              threadPitchMm={previewPitch}
              onChangeDiameter={(nextD, nextPitch) => {
                setPreviewDiameter(nextD);
                if (nextPitch !== undefined) setPreviewPitch(nextPitch);
              }}
              onChangeThreadPitch={setPreviewPitch}
            />

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Nombre de dents / goujures (Z)
              </label>
              <div className="flex flex-wrap gap-1.5">
                {spec.allowedFlutes.map((z) => {
                  const active = previewFlutes === z;
                  return (
                    <button
                      key={z}
                      onClick={() => setPreviewFlutes(z)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-mono font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-sky-600 text-white border-sky-600'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      Z = {z}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-slate-100 text-sm">
            <div>
              <h3 className="font-semibold text-slate-900 mb-1.5">Opérations adaptées</h3>
              <ul className="space-y-1 text-slate-600">
                {spec.mainOperations.map((op) => (
                  <li key={op} className="flex items-start gap-2">
                    <span className="text-sky-600 font-semibold">·</span>
                    <span>{op}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="font-semibold text-slate-900 mb-1.5">Règle de sécurité</h3>
              <p className="text-slate-600 leading-relaxed">{spec.limitationNote}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Profiles Reference Grid */}
      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <h2 className="text-lg font-semibold text-slate-900 mb-1">
          Comparatif des géométries d’outils rotatifs
        </h2>
        <p className="text-sm text-slate-600 mb-4">
          Le nombre de dents (Z) augmente le débit de copeaux (Vf = N × Z × fz), mais réduit l’espace d’évacuation des copeaux : on préfère Z = 2 ou 3 en aluminium et Z = 4 ou 5 en acier.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {(Object.keys(CUTTER_PROFILES) as CutterProfileCode[]).map((code) => {
            const prof = CUTTER_PROFILES[code];
            return (
              <div key={code} className="rounded-lg border border-slate-200 p-4 bg-slate-50/50">
                <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
                  <span className="font-mono font-semibold text-slate-900">{prof.isoLabel}</span>
                  <span className="font-mono">{prof.tipAngleDeg}°</span>
                </div>
                <div className="text-sm font-semibold text-slate-900 mb-1.5">{prof.name}</div>
                <p className="text-xs text-slate-600 leading-relaxed mb-3">{prof.description}</p>
                <div className="space-y-1 text-xs font-mono text-slate-700">
                  <div className="flex justify-between">
                    <span>Robustesse</span>
                    <span>{'★'.repeat(prof.strengthRating)}{'☆'.repeat(5 - prof.strengthRating)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Polyvalence</span>
                    <span>{'★'.repeat(prof.versatilityRating)}{'☆'.repeat(5 - prof.versatilityRating)}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
