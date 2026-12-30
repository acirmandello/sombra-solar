import React, { useState } from 'react';
import {
  Building2,
  CalendarRange,
  Crosshair,
  Eye,
  EyeOff,
  FileText,
  Flame,
  Loader2,
  MapPinPlus,
  Sprout,
  Sun,
  Sunrise,
  Sunset,
  Trash2,
  Zap,
} from 'lucide-react';
import { EXPOSURE_ZONE_META, GARDEN_MARKER_PRESETS } from '../data/presets';
import type { EvaluatedMarker } from './SolarReportDialog';
import type {
  ExposureZoneKey,
  GardenMarkerKind,
  HeatmapMetric,
  HeatmapSurfaces,
  PointInspection,
  SolarAnalysisMode,
  SolarAnalysisResult,
} from '../types';

interface SolarAnalysisPanelProps {
  analysis: SolarAnalysisResult | null;
  analysisMode: SolarAnalysisMode;
  isComputing: boolean;
  showHeatmap: boolean;
  heatmapOpacity: number;
  heatmapMetric: HeatmapMetric;
  heatmapSurfaces: HeatmapSurfaces;
  showSeasonalArcs: boolean;
  pointInspection: PointInspection | null;
  isInspectMode: boolean;
  isPlaceMarkerMode: boolean;
  pendingMarkerKind: GardenMarkerKind;
  evaluatedMarkers: EvaluatedMarker[];
  neighborsVisible: boolean;
  onRunAnalysis: (mode: SolarAnalysisMode) => void;
  onToggleHeatmap: (visible: boolean) => void;
  onHeatmapOpacityChange: (opacity: number) => void;
  onHeatmapMetricChange: (metric: HeatmapMetric) => void;
  onToggleHeatmapSurface: (surface: keyof HeatmapSurfaces) => void;
  onToggleSeasonalArcs: () => void;
  onToggleInspectMode: () => void;
  onPendingMarkerKindChange: (kind: GardenMarkerKind) => void;
  onTogglePlaceMarkerMode: () => void;
  onDeleteMarker: (id: string) => void;
  onOpenReport: () => void;
  onQuickJumpTime: (minutes: number) => void;
  onToggleNeighbors: () => void;
}

const ZONE_ORDER: ExposureZoneKey[] = [
  'full-sun',
  'partial-sun',
  'partial-shade',
  'shaded',
];

export const SolarAnalysisPanel: React.FC<SolarAnalysisPanelProps> = ({
  analysis,
  analysisMode,
  isComputing,
  showHeatmap,
  heatmapOpacity,
  heatmapMetric,
  heatmapSurfaces,
  showSeasonalArcs,
  pointInspection,
  isInspectMode,
  isPlaceMarkerMode,
  pendingMarkerKind,
  evaluatedMarkers,
  neighborsVisible,
  onRunAnalysis,
  onToggleHeatmap,
  onHeatmapOpacityChange,
  onHeatmapMetricChange,
  onToggleHeatmapSurface,
  onToggleSeasonalArcs,
  onToggleInspectMode,
  onPendingMarkerKindChange,
  onTogglePlaceMarkerMode,
  onDeleteMarker,
  onOpenReport,
  onQuickJumpTime,
  onToggleNeighbors,
}) => {
  const [expandedZone, setExpandedZone] = useState<ExposureZoneKey | null>('full-sun');

  return (
    <div className="panel-scroll">
      <div className="panel-intro">
        <Flame size={15} />
        <span>
          Visualize solar irradiance, shadow impact, and sunlight access across{' '}
          <strong>facades, roofs, and terrain</strong> in 3D and in real time.
        </span>
      </div>

      {/* 3D Solar Irradiance & Shadow Heatmap Controls */}
      <div className="panel-section">
        <div className="section-head-row">
          <h3 className="section-title">
            <Zap size={13} /> 3D Heatmap Mode
          </h3>
          <button
            type="button"
            className={`mini-pill-btn ${showHeatmap ? 'is-active' : ''}`}
            onClick={() => onToggleHeatmap(!showHeatmap)}
          >
            {showHeatmap ? 'Heatmap On' : 'Heatmap Off'}
          </button>
        </div>

        <div className="heatmap-metric-grid" role="group" aria-label="3D heatmap metric">
          <button
            type="button"
            className={`metric-pill-btn ${heatmapMetric === 'irradiance-daily' ? 'is-active' : ''}`}
            onClick={() => {
              onHeatmapMetricChange('irradiance-daily');
              onToggleHeatmap(true);
            }}
          >
            <strong>Irradiance</strong>
            <span>kWh/m² · day</span>
          </button>
          <button
            type="button"
            className={`metric-pill-btn ${heatmapMetric === 'irradiance-live' ? 'is-active' : ''}`}
            onClick={() => {
              onHeatmapMetricChange('irradiance-live');
              onToggleHeatmap(true);
            }}
          >
            <strong>Live Real-Time</strong>
            <span>W/m² · instant</span>
          </button>
          <button
            type="button"
            className={`metric-pill-btn ${heatmapMetric === 'shadow-impact' ? 'is-active' : ''}`}
            onClick={() => {
              onHeatmapMetricChange('shadow-impact');
              onToggleHeatmap(true);
            }}
          >
            <strong>Shadow Impact</strong>
            <span>% shaded</span>
          </button>
          <button
            type="button"
            className={`metric-pill-btn ${heatmapMetric === 'garden-zones' ? 'is-active' : ''}`}
            onClick={() => {
              onHeatmapMetricChange('garden-zones');
              onToggleHeatmap(true);
            }}
          >
            <strong>Garden Zones</strong>
            <span>4 sun zones</span>
          </button>
        </div>

        <div className="surface-toggle-row" role="group" aria-label="3D heatmap target surfaces">
          <span className="surface-toggle-label">Surfaces:</span>
          <button
            type="button"
            className={`mini-pill-btn ${heatmapSurfaces.facades ? 'is-active' : ''}`}
            onClick={() => onToggleHeatmapSurface('facades')}
          >
            Facades
          </button>
          <button
            type="button"
            className={`mini-pill-btn ${heatmapSurfaces.roofs ? 'is-active' : ''}`}
            onClick={() => onToggleHeatmapSurface('roofs')}
          >
            Roofs
          </button>
          <button
            type="button"
            className={`mini-pill-btn ${heatmapSurfaces.terrain ? 'is-active' : ''}`}
            onClick={() => onToggleHeatmapSurface('terrain')}
          >
            Terrain
          </button>
        </div>

        {analysis?.surfaceStats && (
          <div className="surface-kpi-strip">
            <div className="surface-kpi">
              <span>Roofs</span>
              <strong>{analysis.surfaceStats.roofAvgKwh}</strong>
              <small>kWh/m² (peak {analysis.surfaceStats.roofPeakKwh})</small>
            </div>
            <div className="surface-kpi">
              <span>Facades</span>
              <strong>{analysis.surfaceStats.facadeAvgKwh}</strong>
              <small>kWh/m² ({analysis.surfaceStats.facadeShadowPct}% shade)</small>
            </div>
            <div className="surface-kpi">
              <span>Terrain</span>
              <strong>{analysis.surfaceStats.terrainAvgKwh}</strong>
              <small>kWh/m² ({analysis.surfaceStats.livePeakWm2} W/m²)</small>
            </div>
          </div>
        )}
      </div>

      {/* 4 Recommended Garden Analyses */}
      <div className="panel-section">
        <h3 className="section-title">4 Garden &amp; Property Analyses</h3>
        <div className="analysis-cards">
          <button
            type="button"
            className={`analysis-card ${analysisMode === 'morning' && showHeatmap ? 'is-active' : ''}`}
            disabled={isComputing}
            onClick={() => {
              onQuickJumpTime(8 * 60 + 45);
              onRunAnalysis('morning');
            }}
          >
            <Sunrise size={16} />
            <div className="analysis-card-copy">
              <strong>1. Morning Sunlight</strong>
              <span>Early-day gentle exposure (sunrise–12:00)</span>
            </div>
          </button>

          <button
            type="button"
            className={`analysis-card ${analysisMode === 'afternoon' && showHeatmap ? 'is-active' : ''}`}
            disabled={isComputing}
            onClick={() => {
              onQuickJumpTime(15 * 60 + 15);
              onRunAnalysis('afternoon');
            }}
          >
            <Sunset size={16} />
            <div className="analysis-card-copy">
              <strong>2. Afternoon Sunlight</strong>
              <span>Stronger western &amp; late-day heat (12:00–sunset)</span>
            </div>
          </button>

          <button
            type="button"
            className={`analysis-card ${analysisMode === 'full-day' && showHeatmap ? 'is-active' : ''}`}
            disabled={isComputing}
            onClick={() => onRunAnalysis('full-day')}
          >
            <Building2 size={16} />
            <div className="analysis-card-copy">
              <strong>3. Building Shadows &amp; Full Day</strong>
              <span>Full-day exposure map with structure shadows</span>
            </div>
          </button>

          <button
            type="button"
            className={`analysis-card ${analysisMode === 'seasonal' && showHeatmap ? 'is-active' : ''}`}
            disabled={isComputing}
            onClick={() => onRunAnalysis('seasonal')}
          >
            <CalendarRange size={16} />
            <div className="analysis-card-copy">
              <strong>4. Seasonal Variation</strong>
              <span>Compare Summer vs Winter solstice sunlight</span>
            </div>
          </button>
        </div>

        <div className="action-stack">
          <button
            type="button"
            className="primary-btn full-width"
            disabled={isComputing}
            onClick={() => onRunAnalysis(analysisMode)}
          >
            {isComputing ? (
              <>
                <Loader2 size={15} className="spin" />
                <span>Simulating 3D sun rays…</span>
              </>
            ) : (
              <>
                <Sun size={15} />
                <span>
                  {analysis ? 'Recompute Solar Exposure Map' : 'Generate Solar Exposure Map'}
                </span>
              </>
            )}
          </button>

          <div className="btn-row">
            <button
              type="button"
              className={`ghost-btn ${showHeatmap ? 'is-active-subtle' : ''}`}
              disabled={!analysis}
              onClick={() => onToggleHeatmap(!showHeatmap)}
            >
              {showHeatmap ? <Eye size={14} /> : <EyeOff size={14} />}
              <span>{showHeatmap ? 'Overlay On' : 'Overlay Off'}</span>
            </button>
            <button
              type="button"
              className={`ghost-btn ${isInspectMode ? 'is-active-subtle' : ''}`}
              disabled={!analysis}
              onClick={onToggleInspectMode}
            >
              <Crosshair size={14} />
              <span>{isInspectMode ? 'Probing Map…' : 'Probe Spot'}</span>
            </button>
          </div>
          <button
            type="button"
            className="secondary-btn full-width"
            onClick={onOpenReport}
          >
            <FileText size={14} />
            <span>Open Printable Solar Report</span>
          </button>
        </div>

        {analysis && showHeatmap && (
          <div className="inspector-field compact-top">
            <div className="field-label-row">
              <label htmlFor="heatmap-opacity">Map Overlay Opacity</label>
              <span className="val-pill">{Math.round(heatmapOpacity * 100)}%</span>
            </div>
            <input
              id="heatmap-opacity"
              type="range"
              min={0.2}
              max={0.95}
              step={0.05}
              value={heatmapOpacity}
              onChange={(e) => onHeatmapOpacityChange(Number(e.target.value))}
            />
          </div>
        )}
      </div>

      {/* Point Inspection Readout */}
      {pointInspection && (
        <div className="panel-section">
          <div className="probe-card">
            <div className="probe-header">
              <span
                className="zone-badge"
                style={{
                  backgroundColor: EXPOSURE_ZONE_META[pointInspection.zone].color,
                  color: EXPOSURE_ZONE_META[pointInspection.zone].textColor,
                }}
              >
                {pointInspection.surface.toUpperCase()} · {EXPOSURE_ZONE_META[pointInspection.zone].shortLabel}
              </span>
              <span className="probe-coords">
                X {pointInspection.x}m{pointInspection.y !== undefined ? `, Y ${pointInspection.y}m` : ''}, Z {pointInspection.z}m
              </span>
            </div>
            <div className="probe-metrics">
              <div>
                <strong>{pointInspection.irradianceKwh}</strong>
                <span>kWh/m²/day</span>
              </div>
              <div>
                <strong>{pointInspection.liveWm2}</strong>
                <span>W/m² live</span>
              </div>
              <div>
                <strong>{pointInspection.shadowPct}%</strong>
                <span>Shadow</span>
              </div>
            </div>
            <div className="probe-sub-row">
              <span>Full day: {pointInspection.totalHours}h</span>
              <span>AM: {pointInspection.morningHours}h</span>
              <span>PM: {pointInspection.afternoonHours}h</span>
            </div>
          </div>
        </div>
      )}

      {/* Results: Exposure Map Breakdown & Garden Guide */}
      {analysis && (
        <>
          <div className="panel-section">
            <div className="section-head-row">
              <h3 className="section-title">Solar Exposure Map</h3>
              <span className="muted-tag">{analysis.dateIso}</span>
            </div>

            {/* Summary KPIs */}
            <div className="kpi-grid">
              <div className="kpi-box">
                <span className="kpi-val">{analysis.avgHours}h</span>
                <span className="kpi-lbl">Avg Sun / Day</span>
              </div>
              <div className="kpi-box">
                <span className="kpi-val">{analysis.morningAvgHours}h</span>
                <span className="kpi-lbl">Morning Avg</span>
              </div>
              <div className="kpi-box">
                <span className="kpi-val">{analysis.afternoonAvgHours}h</span>
                <span className="kpi-lbl">Afternoon Avg</span>
              </div>
              <div className="kpi-box">
                <span className="kpi-val">{analysis.buildingShadowImpactPct}%</span>
                <span className="kpi-lbl">Building Shade</span>
              </div>
            </div>

            {/* Stacked Distribution Bar */}
            <div className="zone-bar" aria-label="Solar exposure distribution">
              {ZONE_ORDER.map((z) => {
                const pct = analysis.zonePercentages[z];
                if (pct <= 0) return null;
                return (
                  <div
                    key={z}
                    className="zone-bar-seg"
                    style={{
                      width: `${pct}%`,
                      backgroundColor: EXPOSURE_ZONE_META[z].color,
                    }}
                    title={`${EXPOSURE_ZONE_META[z].label}: ${pct}%`}
                  />
                );
              })}
            </div>

            {/* Toggle Neighbors Quick Test */}
            <div className="compare-row">
              <button
                type="button"
                className="mini-pill-btn"
                onClick={onToggleNeighbors}
              >
                {neighborsVisible ? 'Hide Neighbor Buildings to Test' : 'Restore Neighbor Buildings'}
              </button>
              <button
                type="button"
                className={`mini-pill-btn ${showSeasonalArcs ? 'is-active' : ''}`}
                onClick={onToggleSeasonalArcs}
              >
                {showSeasonalArcs ? 'Hide Solstice Arcs' : 'Show Summer & Winter Arcs'}
              </button>
            </div>
          </div>

          {/* Seasonal Comparison Card */}
          {analysis.seasonalComparison && (
            <div className="panel-section">
              <h3 className="section-title">Summer vs Winter Comparison</h3>
              <div className="season-compare-grid">
                <div className="season-box is-summer">
                  <span className="season-tag">Summer Solstice</span>
                  <span className="season-date">{analysis.seasonalComparison.summerDateIso}</span>
                  <strong>{analysis.seasonalComparison.summerAvgHours} hrs avg</strong>
                  <span className="season-sub">
                    Peak sun: {analysis.seasonalComparison.summerPeakAltDeg}° · Full Sun:{' '}
                    {analysis.seasonalComparison.summerZones['full-sun']}%
                  </span>
                </div>
                <div className="season-box is-winter">
                  <span className="season-tag">Winter Solstice</span>
                  <span className="season-date">{analysis.seasonalComparison.winterDateIso}</span>
                  <strong>{analysis.seasonalComparison.winterAvgHours} hrs avg</strong>
                  <span className="season-sub">
                    Peak sun: {analysis.seasonalComparison.winterPeakAltDeg}° · Full Sun:{' '}
                    {analysis.seasonalComparison.winterZones['full-sun']}%
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* 4-Zone Garden Planting & Landscape Guide */}
          <div className="panel-section">
            <div className="section-head-row">
              <h3 className="section-title">
                <Sprout size={14} className="inline-icon" /> Garden Plan Markers
              </h3>
              <span className="count-pill">{evaluatedMarkers.length}</span>
            </div>
            <div className="marker-place-row">
              <select
                aria-label="Garden marker type"
                className="select-input"
                value={pendingMarkerKind}
                onChange={(e) => onPendingMarkerKindChange(e.target.value as GardenMarkerKind)}
              >
                {(Object.keys(GARDEN_MARKER_PRESETS) as GardenMarkerKind[]).map((k) => (
                  <option key={k} value={k}>
                    {GARDEN_MARKER_PRESETS[k].label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={isPlaceMarkerMode ? 'primary-btn' : 'secondary-btn'}
                onClick={onTogglePlaceMarkerMode}
              >
                <MapPinPlus size={14} />
                <span>{isPlaceMarkerMode ? 'Click Map' : 'Place'}</span>
              </button>
            </div>
            {evaluatedMarkers.length > 0 && (
              <ul className="object-list">
                {evaluatedMarkers.map((ev) => {
                  const preset = GARDEN_MARKER_PRESETS[ev.marker.kind];
                  return (
                    <li key={ev.marker.id} className="object-row">
                      <div className="marker-row-info">
                        <span
                          className="color-dot"
                          style={{ backgroundColor: preset.color }}
                          aria-hidden="true"
                        />
                        <div className="marker-row-copy">
                          <strong>{ev.marker.name}</strong>
                          <span>
                            {ev.totalHours !== null
                              ? `${ev.totalHours}h/day · ${
                                  ev.zone ? EXPOSURE_ZONE_META[ev.zone].shortLabel : ''
                                }`
                              : `X ${ev.marker.x}m, Z ${ev.marker.z}m`}
                          </span>
                        </div>
                        {ev.isIdeal !== null && (
                          <span
                            className={`match-pill ${ev.isIdeal ? 'is-ideal' : 'is-warn'}`}
                          >
                            {ev.isIdeal ? 'Ideal' : 'Adjust'}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        className="row-icon-btn danger"
                        aria-label={`Remove ${ev.marker.name}`}
                        onClick={() => onDeleteMarker(ev.marker.id)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="panel-section">
            <div className="section-head-row">
              <h3 className="section-title">
                <Sprout size={14} className="inline-icon" /> Garden Planting Zones
              </h3>
            </div>
            <div className="zone-accordion">
              {ZONE_ORDER.map((z) => {
                const meta = EXPOSURE_ZONE_META[z];
                const pct = analysis.zonePercentages[z];
                const open = expandedZone === z;
                return (
                  <div key={z} className="zone-item">
                    <button
                      type="button"
                      className="zone-item-header"
                      aria-expanded={open}
                      onClick={() => setExpandedZone(open ? null : z)}
                    >
                      <span
                        className="zone-swatch"
                        style={{ backgroundColor: meta.color }}
                        aria-hidden="true"
                      />
                      <span className="zone-title-wrap">
                        <strong>{meta.label}</strong>
                        <small>{meta.hoursRange}</small>
                      </span>
                      <span className="zone-pct">{pct}%</span>
                    </button>
                    {open && (
                      <div className="zone-item-body">
                        <p>{meta.description}</p>
                        <ul>
                          {meta.gardenTips.map((tip) => (
                            <li key={tip}>{tip}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
