import React, { useEffect, useRef, useState } from 'react';
import {
  Building2,
  Camera,
  Compass,
  Crosshair,
  Flame,
  Globe,
  Loader2,
  Map,
  MapPin,
  Maximize2,
  Move,
  PanelRight,
  Pentagon,
  RotateCw,
  Search,
  Sun,
  X,
} from 'lucide-react';
import { LANGUAGE_OPTIONS, useI18n } from '../i18n/I18nContext';
import { searchLocations } from '../services/geoService';
import type {
  GroundLayerStyle,
  LocationInfo,
  ToolMode,
  TransformGizmoMode,
} from '../types';

interface TopBarProps {
  location: LocationInfo;
  onSelectLocation: (loc: LocationInfo) => void;
  onLoadOsmBuildings: () => void;
  isLoadingOsm: boolean;
  toolMode: ToolMode;
  onToolModeChange: (mode: ToolMode) => void;
  transformMode: TransformGizmoMode;
  onTransformModeChange: (mode: TransformGizmoMode) => void;
  showSunPath: boolean;
  onToggleSunPath: () => void;
  onCameraPreset: (preset: 'perspective' | 'top' | 'north' | 'reset') => void;
  onCaptureSnapshot: () => void;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  hasHeatmap: boolean;
  showHeatmap: boolean;
  onToggleHeatmapQuick: () => void;
  groundLayer: GroundLayerStyle;
  isLoadingTiles: boolean;
  onSelectGroundLayer: (layer: GroundLayerStyle) => void;
}

const GROUND_LAYER_OPTIONS: Array<{
  id: GroundLayerStyle;
  shortLabel: string;
  label: string;
  source: string;
}> = [
  { id: 'architectural', shortLabel: 'Base', label: 'Architectural Base', source: 'Local grid' },
  { id: 'streets', shortLabel: 'OSM', label: 'Street Map', source: 'OpenStreetMap' },
  { id: 'satellite', shortLabel: 'Sat', label: 'Satellite Imagery', source: 'ArcGIS' },
];

export const TopBar: React.FC<TopBarProps> = ({
  location,
  onSelectLocation,
  onLoadOsmBuildings,
  isLoadingOsm,
  toolMode,
  onToolModeChange,
  transformMode,
  onTransformModeChange,
  showSunPath,
  onToggleSunPath,
  onCameraPreset,
  onCaptureSnapshot,
  sidebarOpen,
  onToggleSidebar,
  hasHeatmap,
  showHeatmap,
  onToggleHeatmapQuick,
  groundLayer,
  isLoadingTiles,
  onSelectGroundLayer,
}) => {
  const { lang, setLang, t } = useI18n();
  const [query, setQuery] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const [layerMenuOpen, setLayerMenuOpen] = useState(false);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [results, setResults] = useState<LocationInfo[]>([]);
  const [searching, setSearching] = useState(false);
  const [cameraMode, setCameraMode] = useState<'perspective' | 'top'>('perspective');
  const searchWrapRef = useRef<HTMLDivElement>(null);
  const layerMenuRef = useRef<HTMLDivElement>(null);
  const langMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const list = await searchLocations(query, controller.signal);
        if (!controller.signal.aborted) {
          setResults(list);
        }
      } finally {
        if (!controller.signal.aborted) {
          setSearching(false);
        }
      }
    }, 180);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
      if (layerMenuRef.current && !layerMenuRef.current.contains(e.target as Node)) {
        setLayerMenuOpen(false);
      }
      if (langMenuRef.current && !langMenuRef.current.contains(e.target as Node)) {
        setLangMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const handleChoose = (loc: LocationInfo) => {
    onSelectLocation(loc);
    setQuery('');
    setIsOpen(false);
  };

  const toggleCameraView = () => {
    const next = cameraMode === 'perspective' ? 'top' : 'perspective';
    setCameraMode(next);
    onCameraPreset(next);
  };

  return (
    <header className="topbar" role="banner">
      {/* Brand + Location Search */}
      <div className="topbar-left">
        <div className="brand-pill" title="Sombra Solar 3D Sunlight & Shadow Map">
          <span className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none">
              <circle cx="12" cy="12" r="4.5" fill="currentColor" />
              <g stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                <line x1="12" y1="2" x2="12" y2="5" />
                <line x1="12" y1="19" x2="12" y2="22" />
                <line x1="2" y1="12" x2="5" y2="12" />
                <line x1="19" y1="12" x2="22" y2="12" />
                <line x1="4.9" y1="4.9" x2="7.1" y2="7.1" />
                <line x1="16.9" y1="16.9" x2="19.1" y2="19.1" />
                <line x1="19.1" y1="4.9" x2="16.9" y2="7.1" />
                <line x1="7.1" y1="16.9" x2="4.9" y2="19.1" />
              </g>
            </svg>
          </span>
          <span className="brand-name">Sombra Solar</span>
        </div>

        <div className="search-wrap" ref={searchWrapRef}>
          <div className="search-input-box">
            <Search size={16} className="search-icon" aria-hidden="true" />
            <input
              type="search"
              className="search-input"
              aria-label="Search address or coordinates"
              placeholder={`${location.name} (${location.lat.toFixed(2)}, ${location.lng.toFixed(2)})`}
              value={query}
              onFocus={() => setIsOpen(true)}
              onChange={(e) => {
                setQuery(e.target.value);
                setIsOpen(true);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && results.length > 0) {
                  e.preventDefault();
                  handleChoose(results[0]);
                } else if (e.key === 'Escape') {
                  setIsOpen(false);
                }
              }}
            />
            {query && (
              <button
                type="button"
                className="icon-clear-btn"
                aria-label="Clear search"
                onClick={() => setQuery('')}
              >
                <X size={14} />
              </button>
            )}
          </div>

          {isOpen && (
            <div className="search-dropdown" role="listbox" aria-label="Location results">
              <div className="search-dropdown-header">
                <span>
                  {searching ? 'Searching locations…' : 'Addresses, Cities, or Lat, Lng'}
                </span>
                <span className="coord-hint">e.g. -23.55, -46.63</span>
              </div>
              {results.length === 0 && !searching && (
                <div className="search-empty">
                  No match found. Try a city name or exact coordinates like <code>48.20, 16.37</code>.
                </div>
              )}
              {results.map((loc) => (
                <button
                  key={`${loc.name}-${loc.lat}-${loc.lng}`}
                  type="button"
                  role="option"
                  className="search-result-item"
                  onClick={() => handleChoose(loc)}
                >
                  <MapPin size={15} className="result-pin" aria-hidden="true" />
                  <div className="result-copy">
                    <span className="result-title">{loc.name}</span>
                    <span className="result-sub">
                      {loc.subtitle} · {loc.lat.toFixed(3)}, {loc.lng.toFixed(3)}
                    </span>
                  </div>
                </button>
              ))}
              <div className="search-dropdown-footer">
                <button
                  type="button"
                  className="osm-fetch-btn"
                  disabled={isLoadingOsm}
                  onClick={() => {
                    setIsOpen(false);
                    onLoadOsmBuildings();
                  }}
                >
                  {isLoadingOsm ? (
                    <Loader2 size={14} className="spin" />
                  ) : (
                    <Building2 size={14} />
                  )}
                  <span>
                    {isLoadingOsm
                      ? t('loadingOsm')
                      : `${t('loadOsmBtn')} (${location.name.split(',')[0]})`}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Center / Right Viewport Toolstrip */}
      <div className="topbar-right">
        <div className="tool-group" role="toolbar" aria-label="3D Object Editing Tools">
          <button
            type="button"
            className={`tool-btn ${
              (toolMode === 'select' || toolMode === 'move') && transformMode === 'translate'
                ? 'is-active'
                : ''
            }`}
            onClick={() => {
              onToolModeChange('select');
              onTransformModeChange('translate');
            }}
            title="Select & Move 3D objects directly with arrows (G)"
            aria-label="Move tool"
            aria-pressed={
              (toolMode === 'select' || toolMode === 'move') && transformMode === 'translate'
            }
          >
            <Move size={16} />
            <span className="tool-label">Move</span>
          </button>
          <button
            type="button"
            className={`tool-btn ${
              toolMode === 'select' && transformMode === 'rotate' ? 'is-active' : ''
            }`}
            onClick={() => {
              onToolModeChange('select');
              onTransformModeChange('rotate');
            }}
            title="Rotate selected 3D object directly with ring gizmo (R)"
            aria-label="Rotate tool"
            aria-pressed={toolMode === 'select' && transformMode === 'rotate'}
          >
            <RotateCw size={16} />
            <span className="tool-label">Rotate</span>
          </button>
          <button
            type="button"
            className={`tool-btn ${
              toolMode === 'select' && transformMode === 'scale' ? 'is-active' : ''
            }`}
            onClick={() => {
              onToolModeChange('select');
              onTransformModeChange('scale');
            }}
            title="Resize width, depth & height directly with 3D handles (S)"
            aria-label="Resize tool"
            aria-pressed={toolMode === 'select' && transformMode === 'scale'}
          >
            <Maximize2 size={16} />
            <span className="tool-label">Resize</span>
          </button>
          <button
            type="button"
            className={`tool-btn ${toolMode === 'draw-polygon' ? 'is-active' : ''}`}
            onClick={() =>
              onToolModeChange(toolMode === 'draw-polygon' ? 'select' : 'draw-polygon')
            }
            title="Draw custom 3D polygon shape on the ground and extrude"
            aria-label="Draw and extrude shape"
            aria-pressed={toolMode === 'draw-polygon'}
          >
            <Pentagon size={16} />
            <span className="tool-label">Draw</span>
          </button>
          {hasHeatmap && (
            <button
              type="button"
              className={`tool-btn hide-xs ${toolMode === 'inspect-point' ? 'is-active' : ''}`}
              onClick={() =>
                onToolModeChange(toolMode === 'inspect-point' ? 'select' : 'inspect-point')
              }
              title="Click anywhere in the garden to inspect exact sunlight hours"
              aria-label="Inspect solar point"
              aria-pressed={toolMode === 'inspect-point'}
            >
              <Crosshair size={16} />
              <span className="tool-label">Probe</span>
            </button>
          )}
        </div>

        <div className="tool-group" role="toolbar" aria-label="Camera and view controls">
          <button
            type="button"
            className={`tool-btn ${cameraMode === 'top' ? 'is-active' : ''}`}
            onClick={toggleCameraView}
            title={cameraMode === 'top' ? 'Switch to 3D perspective' : 'Switch to 2D top-down plan'}
            aria-label="Toggle 2D and 3D view"
          >
            <Compass size={16} />
            <span className="tool-label">{cameraMode === 'top' ? '2D' : '3D'}</span>
          </button>
          <div className="layer-menu-wrap" ref={layerMenuRef}>
            <button
              type="button"
              className={`tool-btn ${groundLayer !== 'architectural' ? 'is-active' : ''}`}
              disabled={isLoadingTiles}
              onClick={() => setLayerMenuOpen((v) => !v)}
              title={t('groundLayerBtnTitle')}
              aria-label={t('groundLayerMenu')}
              aria-haspopup="menu"
              aria-expanded={layerMenuOpen}
            >
              {isLoadingTiles ? <Loader2 size={16} className="spin" /> : <Map size={16} />}
              <span className="tool-label">
                {groundLayer === 'satellite'
                  ? t('layerSatelliteShort')
                  : groundLayer === 'streets'
                    ? t('layerStreetsShort')
                    : t('layerArchitecturalShort')}
              </span>
            </button>
            {layerMenuOpen && (
              <div className="layer-menu-dropdown" role="menu" aria-label={t('groundLayerMenu')}>
                <div className="search-dropdown-header">
                  <span>{t('groundLayerMenu')}</span>
                </div>
                {GROUND_LAYER_OPTIONS.map((opt) => {
                  const active = opt.id === groundLayer;
                  const localizedLabel =
                    opt.id === 'satellite'
                      ? t('layerSatellite')
                      : opt.id === 'streets'
                        ? t('layerStreets')
                        : t('layerArchitectural');
                  const localizedSource =
                    opt.id === 'satellite'
                      ? t('layerSatelliteSource')
                      : opt.id === 'streets'
                        ? t('layerStreetsSource')
                        : t('layerArchitecturalSource');
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={active}
                      className={`layer-menu-item ${active ? 'is-selected' : ''}`}
                      onClick={() => {
                        onSelectGroundLayer(opt.id);
                        setLayerMenuOpen(false);
                      }}
                    >
                      <span className="layer-menu-title">{localizedLabel}</span>
                      <span className="layer-menu-source">{localizedSource}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <div className="layer-menu-wrap" ref={langMenuRef}>
            <button
              type="button"
              className="tool-btn"
              onClick={() => setLangMenuOpen((v) => !v)}
              title={t('languageBtnTitle')}
              aria-label={t('languageMenu')}
              aria-haspopup="menu"
              aria-expanded={langMenuOpen}
            >
              <Globe size={16} />
              <span className="tool-label">
                {LANGUAGE_OPTIONS.find((opt) => opt.code === lang)?.shortLabel ?? 'EN'}
              </span>
            </button>
            {langMenuOpen && (
              <div className="layer-menu-dropdown" role="menu" aria-label={t('languageMenu')}>
                <div className="search-dropdown-header">
                  <span>{t('languageMenu')}</span>
                </div>
                {LANGUAGE_OPTIONS.map((opt) => {
                  const active = opt.code === lang;
                  return (
                    <button
                      key={opt.code}
                      type="button"
                      role="menuitemradio"
                      aria-checked={active}
                      className={`layer-menu-item ${active ? 'is-selected' : ''}`}
                      onClick={() => {
                        setLang(opt.code);
                        setLangMenuOpen(false);
                      }}
                    >
                      <span className="layer-menu-title">{opt.nativeLabel}</span>
                      <span className="layer-menu-source">{opt.shortLabel}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <button
            type="button"
            className={`tool-btn ${showHeatmap ? 'is-active' : ''}`}
            onClick={onToggleHeatmapQuick}
            title={t('heatmapTitle')}
            aria-label={t('heatmap')}
            aria-pressed={showHeatmap}
          >
            <Flame size={16} />
            <span className="tool-label">{t('heatmap')}</span>
          </button>
          <button
            type="button"
            className={`tool-btn ${showSunPath ? 'is-active' : ''}`}
            onClick={onToggleSunPath}
            title={t('sunPathTitle')}
            aria-label={t('sunPath')}
            aria-pressed={showSunPath}
          >
            <Sun size={16} />
          </button>
          <button
            type="button"
            className="tool-btn hide-xs"
            onClick={onCaptureSnapshot}
            title={t('snapshotTitle')}
            aria-label={t('snapshotTitle')}
          >
            <Camera size={16} />
          </button>
          <button
            type="button"
            className={`tool-btn ${sidebarOpen ? 'is-active' : ''}`}
            onClick={onToggleSidebar}
            title={t('studioTitle')}
            aria-label={t('studio')}
            aria-expanded={sidebarOpen}
          >
            <PanelRight size={16} />
            <span className="tool-label">{t('studio')}</span>
          </button>
        </div>
      </div>
    </header>
  );
};
