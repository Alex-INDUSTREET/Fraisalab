import React, { useMemo, useState } from 'react';
import {
  Check,
  Edit3,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Wrench,
} from 'lucide-react';
import { MILLING_TOOLS, TAP_SPECS, TOOL_LIST } from '../data/latheData';
import {
  buildToolMagazineLabel,
  formatDiameterMm,
  ISO_TOOL_MAGAZINE,
} from '../engine/gcodeEngine';
import {
  ActiveToolConfig,
  IsoToolPreset,
  ToolCategoryId,
} from '../types/lathe';
import { DiameterTenthControl } from './DiameterTenthControl';
import { ToolGeometryPreview } from './ToolGeometryPreview';

interface ToolMagazinePanelProps {
  toolMagazine: Record<number, IsoToolPreset>;
  activeTool: ActiveToolConfig;
  onEquipTool: (tool: ActiveToolConfig) => void;
  onSaveMagazineTool: (
    tNumber: number,
    config: ActiveToolConfig,
    customName?: string
  ) => void;
  onDeleteMagazineTool: (tNumber: number) => void;
  onResetMagazineDefaults: () => void;
}

export function getNextAvailableSlot(magazine: Record<number, IsoToolPreset>): number {
  for (let t = 13; t <= 99; t++) {
    if (!magazine[t]) return t;
  }
  for (let t = 1; t <= 99; t++) {
    if (!magazine[t]) return t;
  }
  return 13;
}

export const ToolMagazinePanel: React.FC<ToolMagazinePanelProps> = ({
  toolMagazine,
  activeTool,
  onEquipTool,
  onSaveMagazineTool,
  onDeleteMagazineTool,
  onResetMagazineDefaults,
}) => {
  const magazineList = useMemo(
    () =>
      Object.values(toolMagazine).sort((a, b) => a.tNumber - b.tNumber),
    [toolMagazine]
  );

  const [isEditing, setIsEditing] = useState(false);
  const [slotNumber, setSlotNumber] = useState<number>(() =>
    getNextAvailableSlot(toolMagazine)
  );
  const [customName, setCustomName] = useState<string>('');
  const [draftConfig, setDraftConfig] = useState<ActiveToolConfig>(() => ({
    ...activeTool,
  }));
  const [feedback, setFeedback] = useState<string | null>(null);

  const spec = MILLING_TOOLS[draftConfig.categoryId];

  const openNewToolEditor = () => {
    const nextT = getNextAvailableSlot(toolMagazine);
    setSlotNumber(nextT);
    setCustomName('');
    setDraftConfig({ ...activeTool });
    setIsEditing(true);
  };

  const openEditTool = (preset: IsoToolPreset) => {
    setSlotNumber(preset.tNumber);
    const prefix = `T${String(preset.tNumber).padStart(2, '0')} · `;
    const stripped = preset.label.startsWith(prefix)
      ? preset.label.slice(prefix.length)
      : preset.label;
    setCustomName(stripped);
    setDraftConfig({ ...preset.config });
    setIsEditing(true);
  };

  const handleCategoryChange = (categoryId: ToolCategoryId) => {
    const nextSpec = MILLING_TOOLS[categoryId];
    setDraftConfig((prev) => ({
      ...prev,
      categoryId,
      diameterMm: nextSpec.defaultDiameterMm,
      flutesCount: nextSpec.defaultFlutes,
      tipAngleDeg: nextSpec.defaultTipAngleDeg,
      fluteLengthMm: nextSpec.usefulCutLengthMm,
      toolStickoutMm: nextSpec.defaultStickoutMm,
      threadPitchMm:
        categoryId === 'taraud_machine'
          ? (TAP_SPECS[nextSpec.defaultDiameterMm]?.pitchMm ?? 1.5)
          : prev.threadPitchMm,
    }));
  };

  const handleSave = (andEquip: boolean) => {
    const cleanSlot = Math.max(1, Math.min(99, Math.round(slotNumber) || 13));
    const cleanConfig: ActiveToolConfig = {
      ...draftConfig,
      diameterMm: Math.round(draftConfig.diameterMm * 10) / 10,
      toolStickoutMm: Math.max(
        draftConfig.toolStickoutMm,
        draftConfig.fluteLengthMm + 4
      ),
    };
    onSaveMagazineTool(cleanSlot, cleanConfig, customName);
    if (andEquip) {
      onEquipTool(cleanConfig);
    }
    setFeedback(
      `T${String(cleanSlot).padStart(2, '0')} enregistré${andEquip ? ' et monté' : ''}`
    );
    window.setTimeout(() => setFeedback(null), 2200);
    setIsEditing(false);
  };

  const hasCustomOrModified = useMemo(() => {
    const keys = Object.keys(toolMagazine).map(Number);
    if (keys.some((k) => !ISO_TOOL_MAGAZINE[k])) return true;
    return keys.some((k) => toolMagazine[k]?.isCustom);
  }, [toolMagazine]);

  const previewAutoLabel = buildToolMagazineLabel(
    Math.max(1, Math.min(99, Math.round(slotNumber) || 13)),
    draftConfig,
    customName
  );

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-sky-200 bg-sky-50 p-2.5 text-[11px] text-sky-950 leading-relaxed">
        Paramétrez vos fraises, forets ou tarauds au dixième de millimètre (0,1 mm) et associez-les à un poste <strong className="font-mono">Txx</strong> pour les appeler avec <strong className="font-mono">Txx M06</strong>.
      </div>

      {/* Header Actions */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <button
          type="button"
          onClick={openNewToolEditor}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-medium hover:bg-sky-700 transition-colors cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Nouvel outil</span>
        </button>

        <div className="flex items-center gap-2">
          {feedback && (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
              <Check className="w-3.5 h-3.5" />
              {feedback}
            </span>
          )}
          {hasCustomOrModified && (
            <button
              type="button"
              onClick={onResetMagazineDefaults}
              title="Restaurer le magasin d'origine T01–T12"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-white text-[11px] font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Défauts</span>
            </button>
          )}
        </div>
      </div>

      {/* Inline Tool Parameterizer Form */}
      {isEditing && (
        <div className="rounded-xl border border-sky-300 bg-slate-50 p-3 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-900">
              Paramétrer l’outil du magasin
            </span>
            <button
              type="button"
              onClick={() => setIsEditing(false)}
              className="text-[11px] text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              Annuler
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                Poste ISO (T)
              </label>
              <div className="relative">
                <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 font-mono text-xs font-bold text-slate-500">
                  T
                </span>
                <input
                  type="number"
                  min={1}
                  max={99}
                  step={1}
                  value={slotNumber}
                  onChange={(e) =>
                    setSlotNumber(
                      Math.max(1, Math.min(99, parseInt(e.target.value, 10) || 1))
                    )
                  }
                  aria-label="Numéro de poste outil T"
                  className="w-full pl-5 pr-2 py-1.5 rounded-lg border border-slate-200 bg-white font-mono text-xs font-semibold text-slate-900 focus:outline-none focus:border-sky-500"
                />
              </div>
            </div>

            <div className="col-span-2">
              <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                Nom personnalisé (optionnel)
              </label>
              <input
                type="text"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder="Auto selon Ø et type..."
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-sky-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-[10px] font-semibold text-slate-600 mb-1">
              Famille d’outil
            </label>
            <select
              value={draftConfig.categoryId}
              onChange={(e) =>
                handleCategoryChange(e.target.value as ToolCategoryId)
              }
              aria-label="Famille d'outil"
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-900 focus:outline-none focus:border-sky-500 cursor-pointer"
            >
              {TOOL_LIST.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} ({item.isoCode})
                </option>
              ))}
            </select>
          </div>

          <DiameterTenthControl
            categoryId={draftConfig.categoryId}
            diameterMm={draftConfig.diameterMm}
            threadPitchMm={draftConfig.threadPitchMm}
            onChangeDiameter={(nextD, nextPitch) =>
              setDraftConfig((prev) => ({
                ...prev,
                diameterMm: nextD,
                threadPitchMm: nextPitch ?? prev.threadPitchMm,
              }))
            }
            onChangeThreadPitch={(nextPitch) =>
              setDraftConfig((prev) => ({ ...prev, threadPitchMm: nextPitch }))
            }
          />

          <div className="grid grid-cols-2 gap-2">
            {spec.allowedFlutes.length > 1 && (
              <div>
                <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                  Dents / Goujures (Z)
                </label>
                <div className="flex gap-1">
                  {spec.allowedFlutes.map((z) => (
                    <button
                      key={z}
                      type="button"
                      onClick={() =>
                        setDraftConfig((p) => ({ ...p, flutesCount: z }))
                      }
                      className={`flex-1 py-1 rounded border text-[11px] font-mono font-medium cursor-pointer ${
                        draftConfig.flutesCount === z
                          ? 'bg-sky-600 text-white border-sky-600'
                          : 'bg-white text-slate-700 border-slate-200'
                      }`}
                    >
                      Z{z}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {spec.allowedTipAnglesDeg.length > 1 && (
              <div>
                <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                  Angle pointe / κr
                </label>
                <div className="flex gap-1">
                  {spec.allowedTipAnglesDeg.map((ang) => (
                    <button
                      key={ang}
                      type="button"
                      onClick={() =>
                        setDraftConfig((p) => ({ ...p, tipAngleDeg: ang }))
                      }
                      className={`flex-1 py-1 rounded border text-[11px] font-mono font-medium cursor-pointer ${
                        draftConfig.tipAngleDeg === ang
                          ? 'bg-sky-600 text-white border-sky-600'
                          : 'bg-white text-slate-700 border-slate-200'
                      }`}
                    >
                      {ang}°
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <div>
              <div className="flex justify-between text-slate-600 mb-0.5">
                <span>Goujure Lc</span>
                <span className="font-mono font-semibold text-slate-900">
                  {draftConfig.fluteLengthMm} mm
                </span>
              </div>
              <input
                type="range"
                min={spec.minFluteLengthMm}
                max={spec.maxFluteLengthMm}
                step={1}
                value={draftConfig.fluteLengthMm}
                onChange={(e) => {
                  const lc = parseInt(e.target.value, 10);
                  setDraftConfig((p) => ({
                    ...p,
                    fluteLengthMm: lc,
                    toolStickoutMm: Math.max(p.toolStickoutMm, lc + 4),
                  }));
                }}
                className="w-full precision-slider"
              />
            </div>

            <div>
              <div className="flex justify-between text-slate-600 mb-0.5">
                <span>Sortie</span>
                <span className="font-mono font-semibold text-slate-900">
                  {draftConfig.toolStickoutMm} mm
                </span>
              </div>
              <input
                type="range"
                min={Math.max(spec.minStickoutMm, draftConfig.fluteLengthMm + 4)}
                max={spec.maxStickoutMm}
                step={1}
                value={Math.max(
                  draftConfig.toolStickoutMm,
                  draftConfig.fluteLengthMm + 4
                )}
                onChange={(e) => {
                  const st = parseInt(e.target.value, 10);
                  setDraftConfig((p) => ({
                    ...p,
                    toolStickoutMm: Math.max(st, p.fluteLengthMm + 4),
                  }));
                }}
                className="w-full precision-slider"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1 text-[11px]">
            {[
              { id: 'carbide_tialn', label: 'TiAlN' },
              { id: 'carbide_tin', label: 'TiN' },
              { id: 'hss', label: 'HSS-Co' },
            ].map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() =>
                  setDraftConfig((p) => ({
                    ...p,
                    coating: c.id as ActiveToolConfig['coating'],
                  }))
                }
                className={`py-1 rounded border font-medium cursor-pointer ${
                  draftConfig.coating === c.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>

          <ToolGeometryPreview tool={draftConfig} compact />

          <div className="text-[10px] font-mono text-slate-500 truncate">
            Libellé : {previewAutoLabel}
          </div>

          <div className="flex items-center gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => handleSave(false)}
              className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Enregistrer T{String(slotNumber).padStart(2, '0')}</span>
            </button>
            <button
              type="button"
              onClick={() => handleSave(true)}
              className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-medium hover:bg-sky-700 cursor-pointer"
            >
              <Wrench className="w-3.5 h-3.5" />
              <span>Enreg. + Monter</span>
            </button>
          </div>
        </div>
      )}

      {/* Magazine Slots List */}
      <div className="space-y-1.5 max-h-[300px] overflow-y-auto pr-0.5">
        {magazineList.map((item) => {
          const isBuiltInSlot = Boolean(ISO_TOOL_MAGAZINE[item.tNumber]);
          const isModifiedDefault = isBuiltInSlot && Boolean(item.isCustom);
          const isCustomSlot = !isBuiltInSlot;
          const isEquipped =
            item.config.categoryId === activeTool.categoryId &&
            Math.abs(item.config.diameterMm - activeTool.diameterMm) < 0.05 &&
            item.config.flutesCount === activeTool.flutesCount &&
            item.config.coating === activeTool.coating;

          return (
            <div
              key={item.tNumber}
              className={`rounded-lg border px-2.5 py-2 text-[11px] transition-colors ${
                isEquipped
                  ? 'border-sky-500 bg-sky-50/70'
                  : 'border-slate-200 bg-white'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono font-semibold text-slate-900 truncate">
                      {item.label}
                    </span>
                    {(isCustomSlot || isModifiedDefault) && (
                      <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 font-mono text-[9px] font-semibold shrink-0">
                        Perso
                      </span>
                    )}
                  </div>
                  <div className="font-mono text-[10px] text-slate-500 mt-0.5">
                    Ø{formatDiameterMm(item.config.diameterMm)} mm · Z=
                    {item.config.flutesCount} · Lc {item.config.fluteLengthMm} mm
                    · {item.config.coating === 'hss' ? 'HSS' : item.config.coating === 'carbide_tin' ? 'TiN' : 'TiAlN'}
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => onEquipTool(item.config)}
                    title="Monter cet outil dans la broche"
                    className={`px-2 py-1 rounded border text-[10px] font-medium cursor-pointer ${
                      isEquipped
                        ? 'bg-sky-600 text-white border-sky-600'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {isEquipped ? 'Monté' : 'Monter'}
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditTool(item)}
                    title="Paramétrer cet outil"
                    className="p-1 rounded border border-slate-200 bg-white text-slate-600 hover:text-sky-700 hover:border-sky-300 cursor-pointer"
                  >
                    <Edit3 className="w-3 h-3" />
                  </button>
                  {(isCustomSlot || isModifiedDefault) && (
                    <button
                      type="button"
                      onClick={() => onDeleteMagazineTool(item.tNumber)}
                      title={
                        isModifiedDefault
                          ? 'Rétablir la définition ISO par défaut'
                          : 'Supprimer cet outil du magasin'
                      }
                      className="p-1 rounded border border-slate-200 bg-white text-slate-400 hover:text-rose-600 hover:border-rose-300 cursor-pointer"
                    >
                      {isModifiedDefault ? (
                        <RotateCcw className="w-3 h-3" />
                      ) : (
                        <Trash2 className="w-3 h-3" />
                      )}
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-[11px] text-slate-700 space-y-1">
        <div className="font-semibold text-slate-900">Codes ISO supportés</div>
        <div className="font-mono text-[10px] leading-relaxed text-slate-600">
          G00 (Rapide) · G01 (Linéaire F) · G02/G03 (Arcs I/J ou R) · G04 (Tempo P) · G17/G20/G21 · G28 · G54 · G81/G82/G83/G84/G80 (Cycles perçage/taraudage) · G90/G91 · M03/M04/M05 · M06 · M08/M09 · M30
        </div>
      </div>
    </div>
  );
};
