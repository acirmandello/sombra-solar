import React from 'react';
import { Clock, Pause, Play, Sunrise, Sunset } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import {
  azimuthToCardinal,
  formatMinutes,
  getSeasonalDates,
  type DaySolarSummary,
  type SolarPosition,
} from '../engine/solarMath';

interface SunTimelineBarProps {
  lat: number;
  dateIso: string;
  minutesOfDay: number;
  sunPos: SolarPosition;
  daySummary: DaySolarSummary;
  isPlaying: boolean;
  onDateChange: (dateIso: string) => void;
  onMinutesChange: (minutes: number) => void;
  onTogglePlay: () => void;
  onJumpNow: () => void;
}

export const SunTimelineBar: React.FC<SunTimelineBarProps> = ({
  lat,
  dateIso,
  minutesOfDay,
  sunPos,
  daySummary,
  isPlaying,
  onDateChange,
  onMinutesChange,
  onTogglePlay,
  onJumpNow,
}) => {
  const { t } = useI18n();
  const year = Number(dateIso.slice(0, 4)) || 2026;
  const seasons = getSeasonalDates(lat, year);

  const sunrisePct =
    daySummary.sunriseMinutes !== null ? (daySummary.sunriseMinutes / 1440) * 100 : 25;
  const sunsetPct =
    daySummary.sunsetMinutes !== null ? (daySummary.sunsetMinutes / 1440) * 100 : 75;
  const currentPct = (minutesOfDay / 1440) * 100;

  return (
    <section className="timeline-dock" aria-label="Sun time and date controls">
      <div className="timeline-top-row">
        {/* Left: Play + Clock + Now */}
        <div className="timeline-clock-group">
          <button
            type="button"
            className={`play-btn ${isPlaying ? 'is-playing' : ''}`}
            onClick={onTogglePlay}
            aria-label={isPlaying ? t('pauseAnimation') : t('playAnimation')}
            title={isPlaying ? t('pauseAnimation') : t('playAnimation')}
          >
            {isPlaying ? <Pause size={16} /> : <Play size={16} />}
          </button>

          <div className="time-readout" aria-live="polite">
            <span className="time-value">{formatMinutes(minutesOfDay)}</span>
            <span className={`day-state-badge ${sunPos.isDaylight ? 'is-day' : 'is-night'}`}>
              {sunPos.isDaylight ? t('daylight') : t('night')}
            </span>
          </div>

          <button
            type="button"
            className="now-btn"
            onClick={onJumpNow}
            title={t('nowTitle')}
          >
            <Clock size={13} />
            <span>{t('now')}</span>
          </button>
        </div>

        {/* Middle: Date Picker & Seasonal Presets */}
        <div className="timeline-date-group">
          <label className="date-input-wrap" aria-label="Simulation date">
            <input
              type="date"
              className="date-input"
              value={dateIso}
              onChange={(e) => {
                if (e.target.value) onDateChange(e.target.value);
              }}
            />
          </label>

          <div className="season-pills" role="group" aria-label="Seasonal presets">
            <button
              type="button"
              className={`season-pill ${dateIso === seasons.summerSolstice ? 'is-active' : ''}`}
              onClick={() => onDateChange(seasons.summerSolstice)}
              title={`${t('summer')} (${seasons.summerSolstice})`}
            >
              {t('summer')}
            </button>
            <button
              type="button"
              className={`season-pill ${dateIso === seasons.winterSolstice ? 'is-active' : ''}`}
              onClick={() => onDateChange(seasons.winterSolstice)}
              title={`${t('winter')} (${seasons.winterSolstice})`}
            >
              {t('winter')}
            </button>
            <button
              type="button"
              className={`season-pill ${dateIso === seasons.springEquinox ? 'is-active' : ''}`}
              onClick={() => onDateChange(seasons.springEquinox)}
              title={`${t('equinox')} (${seasons.springEquinox})`}
            >
              {t('equinox')}
            </button>
          </div>
        </div>

        {/* Right: Live Solar Telemetry */}
        <div className="telemetry-chips" aria-label="Solar position metrics">
          <div className="telemetry-chip" title="Sun elevation angle above horizon">
            <span className="tele-label">{t('alt')}</span>
            <span className="tele-val">{sunPos.altitudeDeg.toFixed(1)}°</span>
          </div>
          <div className="telemetry-chip" title="Sun compass azimuth direction">
            <span className="tele-label">{t('az')}</span>
            <span className="tele-val">
              {Math.round(sunPos.azimuthDeg)}° {azimuthToCardinal(sunPos.azimuthDeg)}
            </span>
          </div>
          <div className="telemetry-chip hide-sm" title="Sunrise and sunset local time">
            <Sunrise size={13} aria-hidden="true" />
            <span className="tele-val">
              {daySummary.sunriseMinutes !== null
                ? formatMinutes(daySummary.sunriseMinutes)
                : '--:--'}
            </span>
            <Sunset size={13} aria-hidden="true" />
            <span className="tele-val">
              {daySummary.sunsetMinutes !== null
                ? formatMinutes(daySummary.sunsetMinutes)
                : '--:--'}
            </span>
          </div>
        </div>
      </div>

      {/* Time-of-Day Slider with Daylight Band */}
      <div className="timeline-slider-row">
        <div className="slider-track-shell">
          <div
            className="slider-daylight-band"
            style={{
              left: `${sunrisePct}%`,
              width: `${Math.max(4, sunsetPct - sunrisePct)}%`,
            }}
            aria-hidden="true"
          />
          <div
            className="slider-sun-marker"
            style={{ left: `${currentPct}%` }}
            aria-hidden="true"
          />
          <input
            type="range"
            className="time-range-input"
            aria-label="Time of day slider"
            min={0}
            max={1439}
            step={5}
            value={minutesOfDay}
            onChange={(e) => onMinutesChange(Number(e.target.value))}
          />
        </div>

        <div className="quick-times" role="group" aria-label="Quick time of day">
          <button
            type="button"
            className="quick-time-btn"
            onClick={() => onMinutesChange(8 * 60 + 30)}
          >
            {t('morning')}
          </button>
          <button
            type="button"
            className="quick-time-btn"
            onClick={() => onMinutesChange(daySummary.solarNoonMinutes)}
          >
            {t('noon')}
          </button>
          <button
            type="button"
            className="quick-time-btn"
            onClick={() => onMinutesChange(15 * 60 + 30)}
          >
            {t('afternoon')}
          </button>
        </div>
      </div>
    </section>
  );
};
