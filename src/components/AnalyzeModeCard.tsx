import React from 'react';
import { Flame, Sun, X } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { MONTH_INITIALS, MONTH_SHORT } from '../engine/solarIrradiance';
import type {
  AppViewMode,
  MonthRange,
  PointInspection,
  SceneObject,
} from '../types';

interface AnalyzeModeCardProps {
  viewMode: AppViewMode;
  monthRange: MonthRange;
  selectedObject: SceneObject | null;
  targetObjectId: string | null;
  pointInspection: PointInspection | null;
  onViewModeChange: (mode: AppViewMode) => void;
  onMonthRangeChange: (range: MonthRange) => void;
  onToggleTargetObjectOnly: (objId: string | null) => void;
  onClearInspection: () => void;
}

export const AnalyzeModeCard: React.FC<AnalyzeModeCardProps> = ({
  viewMode,
  monthRange,
  selectedObject,
  targetObjectId,
  pointInspection,
  onViewModeChange,
  onMonthRangeChange,
  onToggleTargetObjectOnly,
  onClearInspection,
}) => {
  const { t } = useI18n();
  const startPct = (monthRange.startMonth / 11) * 100;
  const endPct = (monthRange.endMonth / 11) * 100;
  const periodLabel =
    monthRange.startMonth === monthRange.endMonth
      ? MONTH_SHORT[monthRange.startMonth]
      : `${MONTH_SHORT[monthRange.startMonth]} – ${MONTH_SHORT[monthRange.endMonth]}`;

  const maxMonthly = pointInspection?.monthlyKwh
    ? Math.max(1, ...pointInspection.monthlyKwh)
    : 1;

  return (
    <div className="analyze-dock" aria-label="Visualize and Analyze 3D Solar Potential">
      {/* Dark Translucent VISUALIZE / ANALYZE Switcher Card */}
      <div className="analyze-card">
        <div className="analyze-tabs" role="tablist" aria-label="Map mode">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'visualize'}
            className={`analyze-tab ${viewMode === 'visualize' ? 'is-active' : ''}`}
            onClick={() => onViewModeChange('visualize')}
          >
            <Sun size={15} />
            <span>{t('visualize')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'analyze'}
            className={`analyze-tab ${viewMode === 'analyze' ? 'is-active' : ''}`}
            onClick={() => onViewModeChange('analyze')}
          >
            <Flame size={15} />
            <span>{t('analyze')}</span>
          </button>
        </div>

        {viewMode === 'analyze' && (
          <div className="analyze-body">
            {/* J F M A M J J A S O N D Month Labels */}
            <div className="month-labels-row" aria-hidden="true">
              {MONTH_INITIALS.map((m, idx) => {
                const inRange = idx >= monthRange.startMonth && idx <= monthRange.endMonth;
                return (
                  <span
                    key={`${m}-${idx}`}
                    className={`month-letter ${inRange ? 'is-in' : ''}`}
                  >
                    {m}
                  </span>
                );
              })}
            </div>

            {/* Dual-Handle Month Range Slider */}
            <div className="month-slider-shell">
              <div className="month-track-bg" aria-hidden="true" />
              <div
                className="month-track-fill"
                style={{
                  left: `${startPct}%`,
                  width: `${Math.max(0, endPct - startPct)}%`,
                }}
                aria-hidden="true"
              />
              <input
                type="range"
                className="month-range-input"
                aria-label="Start month"
                min={0}
                max={11}
                step={1}
                value={monthRange.startMonth}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  onMonthRangeChange({
                    startMonth: Math.min(next, monthRange.endMonth),
                    endMonth: monthRange.endMonth,
                  });
                }}
              />
              <input
                type="range"
                className="month-range-input"
                aria-label="End month"
                min={0}
                max={11}
                step={1}
                value={monthRange.endMonth}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  onMonthRangeChange({
                    startMonth: monthRange.startMonth,
                    endMonth: Math.max(next, monthRange.startMonth),
                  });
                }}
              />
            </div>

            {/* Scope Toggle: All Scene Surfaces vs Selected 3D Object */}
            {selectedObject && (
              <div className="analyze-scope-row" role="group" aria-label="Heatmap target scope">
                <button
                  type="button"
                  className={`scope-chip ${targetObjectId === null ? 'is-active' : ''}`}
                  onClick={() => onToggleTargetObjectOnly(null)}
                >
                  {t('allSurfaces')}
                </button>
                <button
                  type="button"
                  className={`scope-chip ${targetObjectId === selectedObject.id ? 'is-active' : ''}`}
                  onClick={() => onToggleTargetObjectOnly(selectedObject.id)}
                  title={`Put solar potential heatmap directly onto ${selectedObject.name}`}
                >
                  {t('onlyPrefix')}: {selectedObject.name.slice(0, 16)}
                </button>
              </div>
            )}

            <p className="analyze-caption">
              {t('analyzeCaption')} ({periodLabel})
            </p>
          </div>
        )}
      </div>

      {/* Surface Solar Potential Readout Card when user clicks any 3D surface */}
      {viewMode === 'analyze' && pointInspection && (
        <div className="surface-potential-card" role="status" aria-live="polite">
          <div className="sp-head">
            <div>
              <span className="sp-surface-tag">
                {pointInspection.surface.toUpperCase()}
              </span>
              <strong>{pointInspection.objectName || t('surfaceFallback')}</strong>
            </div>
            <button
              type="button"
              className="sp-close-btn"
              aria-label="Close surface inspection"
              onClick={onClearInspection}
            >
              <X size={14} />
            </button>
          </div>

          <div className="sp-metrics">
            <div className="sp-metric">
              <strong>{pointInspection.periodKwh.toLocaleString()}</strong>
              <span>kWh/m² ({periodLabel})</span>
            </div>
            <div className="sp-metric">
              <strong>{pointInspection.irradianceKwh}</strong>
              <span>kWh/m² / day</span>
            </div>
            <div className="sp-metric">
              <strong>{pointInspection.totalHours}h</strong>
              <span>{t('sunPerDay')}</span>
            </div>
            <div className="sp-metric">
              <strong>{pointInspection.shadowPct}%</strong>
              <span>{t('shaded')}</span>
            </div>
          </div>

          {pointInspection.monthlyKwh && (
            <div className="sp-monthly-chart" aria-label="Monthly solar potential kWh per square meter">
              {pointInspection.monthlyKwh.map((val, idx) => {
                const inRange = idx >= monthRange.startMonth && idx <= monthRange.endMonth;
                const hPct = Math.max(8, Math.round((val / maxMonthly) * 100));
                return (
                  <div
                    key={idx}
                    className="sp-bar-col"
                    title={`${MONTH_SHORT[idx]}: ${val} kWh/m²`}
                  >
                    <div className="sp-bar-track">
                      <div
                        className={`sp-bar-fill ${inRange ? 'is-in' : ''}`}
                        style={{ height: `${hPct}%` }}
                      />
                    </div>
                    <span>{MONTH_INITIALS[idx]}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
