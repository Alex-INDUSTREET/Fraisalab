import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  Code2,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Save,
  Square,
  StepForward,
  Trash2,
  Upload,
  Wrench,
} from 'lucide-react';
import { MATERIALS } from '../data/latheData';
import { BUILTIN_GCODE_PROGRAMS } from '../engine/gcodeEngine';
import {
  ActiveToolConfig,
  AutoCycleType,
  GCodeParseResult,
  IsoToolPreset,
  SavedCncProgram,
} from '../types/lathe';
import { ToolMagazinePanel } from './ToolMagazinePanel';

export type GCodeSimStatus = 'idle' | 'running' | 'paused';

interface GCodeProgramPanelProps {
  programName: string;
  onProgramNameChange: (name: string) => void;
  programDescription: string;
  onProgramDescriptionChange: (desc: string) => void;
  activeProgramId: string | null;
  gcodeText: string;
  onGcodeTextChange: (nextText: string) => void;
  parseResult: GCodeParseResult;
  simStatus: GCodeSimStatus;
  activeLineIndex: number | null;
  currentStepIndex: number;
  simSpeed: 0.5 | 1 | 2 | 5;
  onSimSpeedChange: (speed: 0.5 | 1 | 2 | 5) => void;
  showToolpath3D: boolean;
  onToggleToolpath3D: () => void;
  resetStockOnStart: boolean;
  onToggleResetStockOnStart: () => void;
  onStartSim: () => void;
  onPauseSim: () => void;
  onStepSim: () => void;
  onStopSim: () => void;
  savedPrograms: SavedCncProgram[];
  onSaveProgram: (asNew?: boolean) => void;
  onLoadProgram: (prog: SavedCncProgram) => void;
  onDeleteProgram: (id: string) => void;
  onNewProgram: () => void;
  onExportNcFile: () => void;
  onGenerateFromCycle: (cycle: AutoCycleType) => void;
  toolMagazine: Record<number, IsoToolPreset>;
  activeTool: ActiveToolConfig;
  onEquipTool: (tool: ActiveToolConfig) => void;
  onSaveMagazineTool: (tNumber: number, config: ActiveToolConfig, customName?: string) => void;
  onDeleteMagazineTool: (tNumber: number) => void;
  onResetMagazineDefaults: () => void;
}

export const GCodeProgramPanel: React.FC<GCodeProgramPanelProps> = ({
  programName,
  onProgramNameChange,
  programDescription,
  onProgramDescriptionChange,
  activeProgramId,
  gcodeText,
  onGcodeTextChange,
  parseResult,
  simStatus,
  activeLineIndex,
  currentStepIndex,
  simSpeed,
  onSimSpeedChange,
  showToolpath3D,
  onToggleToolpath3D,
  resetStockOnStart,
  onToggleResetStockOnStart,
  onStartSim,
  onPauseSim,
  onStepSim,
  onStopSim,
  savedPrograms,
  onSaveProgram,
  onLoadProgram,
  onDeleteProgram,
  onNewProgram,
  onExportNcFile,
  onGenerateFromCycle,
  toolMagazine,
  activeTool,
  onEquipTool,
  onSaveMagazineTool,
  onDeleteMagazineTool,
  onResetMagazineDefaults,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const activeLineRef = useRef<HTMLDivElement | null>(null);
  const [subView, setSubView] = useState<'editor' | 'library' | 'tools_ref'>('editor');
  const [isDragOver, setIsDragOver] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);
  const saveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (activeLineRef.current) {
      activeLineRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [activeLineIndex]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, []);

  const lines = useMemo(() => gcodeText.split(/\r?\n/), [gcodeText]);

  const diagByLine = useMemo(() => {
    const map = new Map<number, { level: 'error' | 'warning' | 'info'; message: string }>();
    for (const d of parseResult.diagnostics) {
      const idx = d.lineNumber - 1;
      const prev = map.get(idx);
      if (!prev || d.level === 'error') {
        map.set(idx, { level: d.level, message: d.message });
      }
    }
    return map;
  }, [parseResult.diagnostics]);

  const handleFileLoad = async (file: File) => {
    try {
      const text = await file.text();
      const baseName = file.name.replace(/\.(nc|gcode|cnc|tap|txt)$/i, '');
      onProgramNameChange(baseName || 'Programme importé');
      onGcodeTextChange(text);
      setSubView('editor');
    } catch {
      // Ignore unreadable file
    }
  };

  const triggerSaveFeedback = (msg: string) => {
    setSaveFeedback(msg);
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      setSaveFeedback(null);
      saveTimerRef.current = null;
    }, 2200);
  };

  const totalSteps = parseResult.steps.length;
  const progressPct =
    totalSteps > 0 ? Math.min(100, Math.round((currentStepIndex / totalSteps) * 100)) : 0;

  const isRunningOrPaused = simStatus !== 'idle';
  const errorCount = parseResult.diagnostics.filter((d) => d.level === 'error').length;
  const warningCount = parseResult.diagnostics.filter((d) => d.level === 'warning').length;

  return (
    <div className="p-3.5 space-y-3.5">
      {/* Sub-navigation: Editor / Saved Library / ISO Tool Table */}
      <div className="flex items-center justify-between gap-1.5 bg-slate-100 p-1 rounded-lg text-[11px] font-medium">
        <button
          type="button"
          onClick={() => setSubView('editor')}
          className={`flex-1 flex items-center justify-center gap-1 py-1.5 px-2 rounded-md transition-colors cursor-pointer ${
            subView === 'editor'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Code2 className="w-3.5 h-3.5" />
          <span>Éditeur ISO</span>
        </button>
        <button
          type="button"
          onClick={() => setSubView('library')}
          className={`flex-1 flex items-center justify-center gap-1 py-1.5 px-2 rounded-md transition-colors cursor-pointer ${
            subView === 'library'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <FolderOpen className="w-3.5 h-3.5" />
          <span>Programmes ({savedPrograms.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setSubView('tools_ref')}
          className={`flex-1 flex items-center justify-center gap-1 py-1.5 px-2 rounded-md transition-colors cursor-pointer ${
            subView === 'tools_ref'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Wrench className="w-3.5 h-3.5" />
          <span>Magasin ({Object.keys(toolMagazine).length})</span>
        </button>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".nc,.gcode,.cnc,.tap,.txt"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) {
            void handleFileLoad(f);
            e.target.value = '';
          }
        }}
      />

      {subView === 'editor' && (
        <div className="space-y-3">
          {/* Program Title & File Actions */}
          <div className="space-y-2">
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={programName}
                onChange={(e) => onProgramNameChange(e.target.value)}
                placeholder="Nom du programme CNC..."
                aria-label="Nom du programme CNC"
                className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-900 focus:outline-none focus:border-sky-500"
              />
              <button
                type="button"
                onClick={() => {
                  onSaveProgram(false);
                  triggerSaveFeedback('Programme enregistré');
                }}
                title="Enregistrer le programme dans la bibliothèque"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-medium hover:bg-sky-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {saveFeedback ? <Check className="w-3.5 h-3.5" /> : <Save className="w-3.5 h-3.5" />}
                <span>{saveFeedback ? 'Enregistré' : 'Enregistrer'}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <Upload className="w-3 h-3" />
                  <span>Charger .nc</span>
                </button>
                <button
                  type="button"
                  onClick={onExportNcFile}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>Exporter .nc</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSaveProgram(true);
                    triggerSaveFeedback('Copie enregistrée');
                  }}
                  title="Enregistrer sous un nouveau programme"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>Dupliquer</span>
                </button>
              </div>

              <select
                aria-label="Générer un programme ISO depuis un cycle"
                value=""
                onChange={(e) => {
                  const val = e.target.value as AutoCycleType;
                  if (val) onGenerateFromCycle(val);
                }}
                className="px-2 py-1 rounded-md border border-slate-200 bg-white text-[11px] font-medium text-slate-700 focus:outline-none focus:border-sky-500 cursor-pointer"
              >
                <option value="">Modèles rapides…</option>
                <option value="surfacage">Générer : Surfaçage (T01)</option>
                <option value="rainure_x">Générer : Rainure X (T03)</option>
                <option value="poche_rect">Générer : Poche rect. (T02)</option>
                <option value="percage_taraudage">Générer : G83 + G84</option>
                <option value="piece_complete">Générer : Pièce multi-outils</option>
              </select>
            </div>
          </div>

          {/* Simulation Playback Bar */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex items-center gap-1">
                {simStatus === 'running' ? (
                  <button
                    type="button"
                    onClick={onPauseSim}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-medium hover:bg-amber-700 cursor-pointer"
                  >
                    <Pause className="w-3.5 h-3.5" />
                    <span>Pause</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={parseResult.steps.length === 0 || parseResult.hasErrors}
                    onClick={onStartSim}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{simStatus === 'paused' ? 'Reprendre' : 'Simuler'}</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={
                    parseResult.steps.length === 0 ||
                    parseResult.hasErrors ||
                    simStatus === 'running'
                  }
                  onClick={onStepSim}
                  title="Exécuter bloc par bloc (1 ligne ISO)"
                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                >
                  <StepForward className="w-3.5 h-3.5" />
                  <span>Pas</span>
                </button>

                {isRunningOrPaused && (
                  <button
                    type="button"
                    onClick={onStopSim}
                    title="Arrêter et rembobiner le programme"
                    className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 text-xs font-medium hover:bg-rose-100 cursor-pointer"
                  >
                    <Square className="w-3 h-3" />
                    <span>Stop</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-0.5 bg-white border border-slate-200 rounded-md p-0.5">
                {([0.5, 1, 2, 5] as const).map((spd) => (
                  <button
                    key={spd}
                    type="button"
                    onClick={() => onSimSpeedChange(spd)}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold cursor-pointer ${
                      simSpeed === spd
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    ×{spd}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={resetStockOnStart}
                  onChange={onToggleResetStockOnStart}
                  className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                />
                <span>Brut neuf au départ</span>
              </label>

              <button
                type="button"
                onClick={onToggleToolpath3D}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium cursor-pointer ${
                  showToolpath3D
                    ? 'bg-sky-50 border-sky-300 text-sky-800'
                    : 'bg-white border-slate-200 text-slate-600'
                }`}
              >
                {showToolpath3D ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                <span>Trajectoire 3D</span>
              </button>
            </div>

            {isRunningOrPaused && totalSteps > 0 && (
              <div className="space-y-1">
                <div className="flex justify-between text-[10px] font-mono text-slate-600">
                  <span>
                    Bloc {Math.min(currentStepIndex + 1, totalSteps)} / {totalSteps}
                    {activeLineIndex !== null ? ` · Ligne ${activeLineIndex + 1}` : ''}
                  </span>
                  <span>{progressPct}%</span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                  <div
                    className="h-full bg-sky-600 transition-all duration-150"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Code Editor / Active Line Execution View */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragOver(true);
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragOver(false);
              const f = e.dataTransfer.files?.[0];
              if (f) void handleFileLoad(f);
            }}
            className={`rounded-lg border overflow-hidden transition-colors ${
              isDragOver ? 'border-sky-500 ring-2 ring-sky-200' : 'border-slate-800'
            } bg-slate-950`}
          >
            <div className="flex items-center justify-between px-2.5 py-1.5 bg-slate-900 border-b border-slate-800 text-[10px] font-mono text-slate-400">
              <span>
                ISO 6983 (G-Code) · {lines.length} lignes
                {isRunningOrPaused ? ' · Lecture active' : ' · Glissez un fichier .nc'}
              </span>
              {!isRunningOrPaused && (
                <button
                  type="button"
                  onClick={() => onGcodeTextChange('')}
                  className="text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  Effacer
                </button>
              )}
            </div>

            {isRunningOrPaused ? (
              <div className="h-[230px] overflow-y-auto py-1.5 font-mono text-[11px] leading-5">
                {lines.map((ln, idx) => {
                  const isActive = activeLineIndex === idx;
                  const diag = diagByLine.get(idx);
                  return (
                    <div
                      key={idx}
                      ref={isActive ? activeLineRef : undefined}
                      className={`flex items-start px-2 ${
                        isActive
                          ? 'bg-sky-500/25 text-white border-l-2 border-sky-400'
                          : diag?.level === 'error'
                          ? 'bg-rose-500/15 text-rose-200'
                          : 'text-slate-300'
                      }`}
                    >
                      <span className="w-7 shrink-0 text-right pr-2 select-none text-slate-500">
                        {idx + 1}
                      </span>
                      <span className="whitespace-pre break-all">{ln || ' '}</span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="flex h-[230px] font-mono text-[11px] leading-5">
                <div
                  ref={gutterRef}
                  aria-hidden="true"
                  className="w-8 py-2 bg-slate-900/70 border-r border-slate-800 text-right pr-1.5 text-slate-500 select-none overflow-hidden"
                >
                  {lines.map((_, idx) => {
                    const diag = diagByLine.get(idx);
                    return (
                      <div
                        key={idx}
                        className={
                          diag?.level === 'error'
                            ? 'text-rose-400 font-bold'
                            : diag?.level === 'warning'
                            ? 'text-amber-400'
                            : ''
                        }
                      >
                        {idx + 1}
                      </div>
                    );
                  })}
                </div>
                <textarea
                  value={gcodeText}
                  onChange={(e) => onGcodeTextChange(e.target.value)}
                  onScroll={(e) => {
                    if (gutterRef.current) {
                      gutterRef.current.scrollTop = e.currentTarget.scrollTop;
                    }
                  }}
                  spellCheck={false}
                  aria-label="Éditeur de code ISO G-code"
                  placeholder="Collez ou saisissez votre programme G-code ISO (ex: G21 G90 G54, T02 M06, G00 X20 Y20 Z10, G01 Z-2 F300...)"
                  className="flex-1 w-full h-full resize-none bg-slate-950 text-slate-100 p-2 font-mono text-[11px] leading-5 focus:outline-none"
                />
              </div>
            )}
          </div>

          {/* Pre-flight Stats & Tools Used */}
          <div className="grid grid-cols-3 gap-1.5 text-center rounded-lg border border-slate-200 bg-slate-50 p-2 text-[11px]">
            <div>
              <div className="text-slate-500">Trajet coupe</div>
              <div className="font-mono font-semibold text-slate-900">
                {parseResult.feedDistanceMm.toFixed(0)} mm
              </div>
            </div>
            <div>
              <div className="text-slate-500">Z min</div>
              <div className="font-mono font-semibold text-slate-900">
                {parseResult.bounds.minZ.toFixed(1)} mm
              </div>
            </div>
            <div>
              <div className="text-slate-500">Durée est.</div>
              <div className="font-mono font-semibold text-slate-900">
                {parseResult.estimatedSeconds.toFixed(0)} s
              </div>
            </div>
          </div>

          {parseResult.toolsUsed.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {parseResult.toolsUsed.map((tu) => (
                <span
                  key={tu.tNumber}
                  className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-mono text-slate-700"
                >
                  {tu.label}
                </span>
              ))}
            </div>
          )}

          {/* Diagnostics (Errors & Warnings) */}
          {(errorCount > 0 || warningCount > 0) && (
            <div className="max-h-28 overflow-y-auto space-y-1">
              {parseResult.diagnostics.slice(0, 6).map((d, idx) => (
                <div
                  key={idx}
                  className={`flex items-start gap-1.5 rounded-md border px-2 py-1.5 text-[11px] ${
                    d.level === 'error'
                      ? 'border-rose-200 bg-rose-50 text-rose-900'
                      : d.level === 'warning'
                      ? 'border-amber-200 bg-amber-50 text-amber-900'
                      : 'border-slate-200 bg-slate-50 text-slate-700'
                  }`}
                >
                  <AlertTriangle
                    className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                      d.level === 'error' ? 'text-rose-600' : 'text-amber-600'
                    }`}
                  />
                  <span>
                    <strong className="font-mono">L.{d.lineNumber}</strong> : {d.message}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {subView === 'library' && (
        <div className="space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-800">
              Notes du programme courant
            </span>
            <button
              type="button"
              onClick={() => {
                onNewProgram();
                setSubView('editor');
              }}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-900 text-white text-[11px] font-medium hover:bg-slate-800 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Nouveau</span>
            </button>
          </div>

          <input
            type="text"
            value={programDescription}
            onChange={(e) => onProgramDescriptionChange(e.target.value)}
            placeholder="Description / gamme d'usinage (optionnel)..."
            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 focus:outline-none focus:border-sky-500"
          />

          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Mes programmes enregistrés ({savedPrograms.length})
            </div>
            {savedPrograms.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3 text-xs text-slate-500 text-center">
                Aucun programme enregistré pour le moment. Cliquez sur <strong>Enregistrer</strong> dans l’éditeur ISO pour sauvegarder votre programme et sa configuration de brut.
              </div>
            ) : (
              <div className="space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
                {savedPrograms.map((prog) => {
                  const isActive = activeProgramId === prog.id;
                  const mat = MATERIALS[prog.stock.materialId];
                  return (
                    <div
                      key={prog.id}
                      className={`rounded-lg border p-2.5 text-xs transition-colors ${
                        isActive
                          ? 'border-sky-500 bg-sky-50/70'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            onLoadProgram(prog);
                            setSubView('editor');
                          }}
                          className="text-left flex-1 min-w-0 cursor-pointer"
                        >
                          <div className="font-semibold text-slate-900 truncate">
                            {prog.name}
                          </div>
                          {prog.description && (
                            <div className="text-[11px] text-slate-600 truncate mt-0.5">
                              {prog.description}
                            </div>
                          )}
                          <div className="text-[10px] font-mono text-slate-500 mt-1">
                            {mat.name} · {prog.stock.lengthXMm}×{prog.stock.widthYMm}×
                            {prog.stock.heightZMm} mm
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteProgram(prog.id)}
                          title="Supprimer ce programme"
                          className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-100">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              <BookOpen className="w-3.5 h-3.5" />
              <span>Exemples ISO prêts à simuler</span>
            </div>
            <div className="space-y-1.5">
              {BUILTIN_GCODE_PROGRAMS.map((prog) => {
                const isActive = activeProgramId === prog.id;
                const mat = MATERIALS[prog.stock.materialId];
                return (
                  <button
                    key={prog.id}
                    type="button"
                    onClick={() => {
                      onLoadProgram(prog);
                      setSubView('editor');
                    }}
                    className={`w-full text-left rounded-lg border p-2.5 text-xs transition-colors cursor-pointer ${
                      isActive
                        ? 'border-sky-500 bg-sky-50/70'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="font-semibold text-slate-900">{prog.name}</div>
                    <div className="text-[11px] text-slate-600 mt-0.5">{prog.description}</div>
                    <div className="text-[10px] font-mono text-slate-500 mt-1">
                      Brut : {mat.name} ({prog.stock.lengthXMm}×{prog.stock.widthYMm}×
                      {prog.stock.heightZMm} mm)
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {subView === 'tools_ref' && (
        <ToolMagazinePanel
          toolMagazine={toolMagazine}
          activeTool={activeTool}
          onEquipTool={onEquipTool}
          onSaveMagazineTool={onSaveMagazineTool}
          onDeleteMagazineTool={onDeleteMagazineTool}
          onResetMagazineDefaults={onResetMagazineDefaults}
        />
      )}
    </div>
  );
};
