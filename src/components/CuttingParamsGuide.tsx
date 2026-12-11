import React from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { MATERIALS, MILLING_TOOLS } from '../data/latheData';
import { ActiveToolConfig, CuttingParams, MachiningMetrics, StockConfig } from '../types/lathe';

interface CuttingParamsGuideProps {
  stock: StockConfig;
  tool: ActiveToolConfig;
  params: CuttingParams;
  metrics: MachiningMetrics;
}

export const CuttingParamsGuide: React.FC<CuttingParamsGuideProps> = ({
  stock,
  tool,
  params,
  metrics,
}) => {
  const mat = MATERIALS[stock.materialId];
  const spec = MILLING_TOOLS[tool.categoryId];
  const vcInRange =
    metrics.cuttingSpeedVc >= mat.recommendedVcMin &&
    metrics.cuttingSpeedVc <= mat.recommendedVcMax;

  return (
    <div className="space-y-8">
      <div className="border-b border-slate-200 pb-5 max-w-3xl">
        <p className="text-xs font-medium text-sky-700 mb-1">
          Physique du fraisage 3 axes · Formation du copeau
        </p>
        <h1 className="text-2xl sm:text-3xl font-semibold text-slate-900 tracking-tight text-balance">
          Paramètres de coupe, avance par dent (fz) et débit de copeaux
        </h1>
        <p className="mt-2 text-sm text-slate-600 leading-relaxed">
          Ces calculs utilisent en direct votre configuration actuelle dans le simulateur ({mat.name}, brut {stock.lengthXMm}×{stock.widthYMm}×{stock.heightZMm} mm, {spec.name} Ø{tool.diameterMm} mm à Z={tool.flutesCount} dents).
        </p>
      </div>

      {/* Live Milling Formulas Row */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-2">
          <div className="text-xs text-slate-500">Vitesse de coupe (Vc)</div>
          <div className="text-2xl font-mono font-semibold text-slate-900">
            {metrics.cuttingSpeedVc.toFixed(0)}{' '}
            <span className="text-sm font-normal text-slate-500">m/min</span>
          </div>
          <div className="text-xs font-mono bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 text-slate-700">
            Vc = (π × D_outil × N) / 1000
          </div>
          <div className="flex items-center gap-1.5 text-xs pt-1">
            {vcInRange ? (
              <>
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="text-emerald-700">
                  Plage idéale pour {mat.name} ({mat.recommendedVcMin}–{mat.recommendedVcMax} m/min)
                </span>
              </>
            ) : (
              <>
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span className="text-amber-700">
                  Hors plage conseillée ({mat.recommendedVcMin}–{mat.recommendedVcMax} m/min)
                </span>
              </>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-2">
          <div className="text-xs text-slate-500">Vitesse d’avance (Vf) &amp; Débit (Q)</div>
          <div className="text-2xl font-mono font-semibold text-slate-900">
            {metrics.feedRateVfMmMin.toFixed(0)}{' '}
            <span className="text-sm font-normal text-slate-500">mm/min</span>
          </div>
          <div className="text-xs font-mono bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 text-slate-700">
            Vf = N × Z × fz · Q = (ap × ae × Vf) / 1000
          </div>
          <p className="text-xs text-slate-600 pt-1">
            Débit actuel : <strong>Q = {metrics.mrrCm3Min.toFixed(1)} cm³/min</strong> (ap ={' '}
            {params.axialDepthApMm.toFixed(1)} / max {metrics.toolMaxApMm.toFixed(1)} mm · ae ={' '}
            {metrics.effectiveAeMm.toFixed(1)} mm, conseillé ≤ {mat.recommendedAeMaxPercent}%).
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-2">
          <div className="text-xs text-slate-500">Rigidité d’outil &amp; Bridage</div>
          <div className="text-2xl font-mono font-semibold text-slate-900">
            L/D = {metrics.toolOverhangRatioLD.toFixed(2)}
          </div>
          <div className="text-xs font-mono bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 text-slate-700">
            δ = (Fr × L_outil³) / (3 × E × I)
          </div>
          <p className="text-xs text-slate-600 pt-1">
            Flèche outil estimée : <strong>{metrics.toolDeflectionMm.toFixed(3)} mm</strong> · Prise en mors{' '}
            <strong>{stock.viseClampingHeightMm} mm</strong>.
          </p>
        </div>
      </div>

      {/* Educational Section */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-3">
          <h2 className="text-lg font-semibold text-slate-900">
            Copeaux en fraisage : avance par dent fz et évacuation
          </h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            En fraisage, chaque dent coupe par intermittence en formant un copeau en virgule dont l’épaisseur varie selon l’engagement radial <strong>ae</strong> et l’avance par dent <strong>fz</strong> :
          </p>
          <ul className="space-y-2 text-sm text-slate-700 pt-1">
            <li>
              <strong>Avance fz trop faible (talonnage)</strong> : la dent glisse et écrouit la surface au lieu de trancher un copeau, provoquant une usure rapide et un échauffement local.
            </li>
            <li>
              <strong>Fraisage en avalant (concordance)</strong> : la dent attaque le copeau au maximum d’épaisseur et sort à zéro, donnant un meilleur état de surface sur fraiseuse CNC.
            </li>
            <li>
              <strong>Perçage et taraudage (-Z)</strong> : en perçage profond, pratiquez le débourrage (remontées périodiques en +Z) pour briser et évacuer les copeaux hors des goujures.
            </li>
          </ul>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-3">
          <h2 className="text-lg font-semibold text-slate-900">
            Repère 3 axes normalisé : X, Y et Z vertical
          </h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            Sur une fraiseuse verticale 3 axes, la broche définit toujours l’axe Z. Face à la machine, les trois mouvements orthogonaux s’organisent ainsi :
          </p>
          <ul className="space-y-2 text-sm text-slate-700 pt-1">
            <li>
              <strong>Axe Z (Vertical)</strong> : monte (+Z) et descend (−Z) la broche. Z = 0 est pris sur le dessus de la pièce ; toute valeur négative usine dans la matière.
            </li>
            <li>
              <strong>Axe X (Gauche ↔ Droite)</strong> : déplace la coupe latéralement le long des mors de l’étau (+X vers la droite).
            </li>
            <li>
              <strong>Axe Y (Avant ↔ Arrière)</strong> : déplace la coupe en profondeur vers l’arrière de la machine (+Y vers la colonne, −Y vers l’opérateur).
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
};
