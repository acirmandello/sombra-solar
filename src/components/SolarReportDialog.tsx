import React from 'react';
import { Printer, X } from 'lucide-react';
import { EXPOSURE_ZONE_META, GARDEN_MARKER_PRESETS } from '../data/presets';
import { formatMinutes, type DaySolarSummary } from '../engine/solarMath';
import type {
  ExposureZoneKey,
  GardenMarker,
  SolarAnalysisResult,
  SolarProject,
} from '../types';

export interface EvaluatedMarker {
  marker: GardenMarker;
  totalHours: number | null;
  morningHours: number | null;
  afternoonHours: number | null;
  zone: ExposureZoneKey | null;
  isIdeal: boolean | null;
}

interface SolarReportDialogProps {
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  project: SolarProject;
  daySummary: DaySolarSummary;
  analysis: SolarAnalysisResult | null;
  evaluatedMarkers: EvaluatedMarker[];
  snapshotUrl: string | null;
}

const ZONE_KEYS: ExposureZoneKey[] = [
  'full-sun',
  'partial-sun',
  'partial-shade',
  'shaded',
];

export const SolarReportDialog: React.FC<SolarReportDialogProps> = ({
  dialogRef,
  project,
  daySummary,
  analysis,
  evaluatedMarkers,
  snapshotUrl,
}) => {
  return (
    <dialog
      ref={dialogRef}
      className="report-dialog"
      aria-labelledby="solar-report-title"
    >
      <div className="report-head">
        <div>
          <h1 id="solar-report-title">Property &amp; Garden Solar Report</h1>
          <p className="report-sub">
            {project.name} · {project.location.name} ({project.location.lat.toFixed(4)},{' '}
            {project.location.lng.toFixed(4)})
          </p>
        </div>
        <div className="report-head-actions no-print">
          <button
            type="button"
            className="primary-btn"
            onClick={() => window.print()}
          >
            <Printer size={15} />
            <span>Print / Save PDF</span>
          </button>
          <form method="dialog">
            <button
              type="submit"
              className="drawer-close-btn"
              aria-label="Close solar report"
            >
              <X size={18} />
            </button>
          </form>
        </div>
      </div>

      <div className="report-body">
        {snapshotUrl && (
          <figure className="report-figure">
            <img
              src={snapshotUrl}
              alt={`3D sunlight and shadow map for ${project.name}`}
              className="report-snapshot"
            />
            <figcaption>
              3D sunlight &amp; shadow view captured on {project.dateIso} at{' '}
              {formatMinutes(project.minutesOfDay)} local time.
            </figcaption>
          </figure>
        )}

        {/* Astronomical Overview */}
        <section className="report-section">
          <h2>Solar &amp; Daylight Summary</h2>
          <div className="report-kpi-row">
            <div className="report-kpi">
              <span>Date</span>
              <strong>{project.dateIso}</strong>
            </div>
            <div className="report-kpi">
              <span>Sunrise / Sunset</span>
              <strong>
                {daySummary.sunriseMinutes !== null
                  ? formatMinutes(daySummary.sunriseMinutes)
                  : '--:--'}{' '}
                –{' '}
                {daySummary.sunsetMinutes !== null
                  ? formatMinutes(daySummary.sunsetMinutes)
                  : '--:--'}
              </strong>
            </div>
            <div className="report-kpi">
              <span>Daylight</span>
              <strong>{daySummary.daylightHours.toFixed(1)} hrs</strong>
            </div>
            <div className="report-kpi">
              <span>Peak Sun Angle</span>
              <strong>{daySummary.maxAltitudeDeg.toFixed(1)}°</strong>
            </div>
          </div>
        </section>

        {/* 4-Zone Exposure Breakdown */}
        {analysis && (
          <section className="report-section">
            <h2>Garden Solar Exposure Zones</h2>
            <div className="report-kpi-row">
              <div className="report-kpi">
                <span>Average Sun / Day</span>
                <strong>{analysis.avgHours} hrs</strong>
              </div>
              <div className="report-kpi">
                <span>Morning Avg</span>
                <strong>{analysis.morningAvgHours} hrs</strong>
              </div>
              <div className="report-kpi">
                <span>Afternoon Avg</span>
                <strong>{analysis.afternoonAvgHours} hrs</strong>
              </div>
              <div className="report-kpi">
                <span>Building Shadow Impact</span>
                <strong>{analysis.buildingShadowImpactPct}%</strong>
              </div>
            </div>

            <div className="report-zone-grid">
              {ZONE_KEYS.map((z) => {
                const meta = EXPOSURE_ZONE_META[z];
                return (
                  <div key={z} className="report-zone-card">
                    <div className="report-zone-head">
                      <span
                        className="zone-swatch"
                        style={{ backgroundColor: meta.color }}
                      />
                      <strong>{meta.label}</strong>
                      <span className="report-zone-pct">
                        {analysis.zonePercentages[z]}%
                      </span>
                    </div>
                    <p className="report-zone-range">{meta.hoursRange}</p>
                    <p className="report-zone-tip">{meta.gardenTips[0]}</p>
                  </div>
                );
              })}
            </div>

            {analysis.seasonalComparison && (
              <div className="report-season-note">
                <strong>Seasonal Variation:</strong> Summer Solstice (
                {analysis.seasonalComparison.summerDateIso}) averages{' '}
                <strong>{analysis.seasonalComparison.summerAvgHours} hrs</strong> (peak{' '}
                {analysis.seasonalComparison.summerPeakAltDeg}°), compared to Winter Solstice (
                {analysis.seasonalComparison.winterDateIso}) at{' '}
                <strong>{analysis.seasonalComparison.winterAvgHours} hrs</strong> (peak{' '}
                {analysis.seasonalComparison.winterPeakAltDeg}°).
              </div>
            )}
          </section>
        )}

        {/* Placed Plant & Patio Markers Table */}
        {evaluatedMarkers.length > 0 && (
          <section className="report-section">
            <h2>Garden Plan Markers &amp; Suitability</h2>
            <div className="report-table-wrap">
              <table className="report-table">
                <thead>
                  <tr>
                    <th>Element</th>
                    <th>Type</th>
                    <th>Position</th>
                    <th>Sun Exposure</th>
                    <th>Zone</th>
                    <th>Match</th>
                  </tr>
                </thead>
                <tbody>
                  {evaluatedMarkers.map((ev) => {
                    const preset = GARDEN_MARKER_PRESETS[ev.marker.kind];
                    return (
                      <tr key={ev.marker.id}>
                        <td>
                          <strong>{ev.marker.name}</strong>
                        </td>
                        <td>{preset.shortTag}</td>
                        <td>
                          X {ev.marker.x}m, Z {ev.marker.z}m
                        </td>
                        <td>
                          {ev.totalHours !== null
                            ? `${ev.totalHours}h (${ev.morningHours}h AM / ${ev.afternoonHours}h PM)`
                            : 'Outside bounds'}
                        </td>
                        <td>{ev.zone ? EXPOSURE_ZONE_META[ev.zone].shortLabel : '—'}</td>
                        <td>
                          {ev.isIdeal === null ? (
                            '—'
                          ) : ev.isIdeal ? (
                            <span className="match-pill is-ideal">Ideal</span>
                          ) : (
                            <span className="match-pill is-warn">Adjust</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </dialog>
  );
};
