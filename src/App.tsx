import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FolderKanban,
  HelpCircle,
  Layers,
  PencilRuler,
  SunMedium,
  X,
} from 'lucide-react';
import { AnalyzeModeCard } from './components/AnalyzeModeCard';
import { ProjectsPanel } from './components/ProjectsPanel';
import { SolarAnalysisPanel } from './components/SolarAnalysisPanel';
import {
  SolarReportDialog,
  type EvaluatedMarker,
} from './components/SolarReportDialog';
import { StudioPanel } from './components/StudioPanel';
import { SunTimelineBar } from './components/SunTimelineBar';
import { TopBar } from './components/TopBar';
import { TransformHud } from './components/TransformHud';
import {
  BUILTIN_LOCATIONS,
  EXPOSURE_ZONE_META,
  GARDEN_MARKER_PRESETS,
} from './data/presets';
import {
  exportEmbeddedModelsForProject,
  hasUploadedModel,
  hydrateStoredCustomModels,
  importEmbeddedModels,
  loadCustomModelFile,
} from './engine/customModelStore';
import { SceneEngine } from './engine/SceneEngine';
import {
  computeDaySolarSummary,
  computeSolarPosition,
} from './engine/solarMath';
import { useI18n } from './i18n/I18nContext';
import { fetchNearbyOsmBuildings } from './services/geoService';
import { fetchGroundMapTiles } from './services/mapTileService';
import {
  loadStoredProjects,
  sanitizeEmbeddedModels,
  sanitizeProject,
  saveStoredProjects,
} from './services/projectStorage';
import type {
  AppViewMode,
  ExposureZoneKey,
  GardenMarker,
  GardenMarkerKind,
  GroundLayerStyle,
  HeatmapMetric,
  HeatmapSurfaces,
  LocationInfo,
  MonthRange,
  ObjectTransformPatch,
  PointInspection,
  RoofStyle,
  SceneObject,
  SidebarTab,
  SolarAnalysisMode,
  SolarAnalysisResult,
  SolarProject,
  ToolMode,
  TransformGizmoMode,
  TreeStyle,
  Vec2,
} from './types';

const ZONE_KEYS: ExposureZoneKey[] = [
  'full-sun',
  'partial-sun',
  'partial-shade',
  'shaded',
];

export const App: React.FC = () => {
  const { t } = useI18n();
  const initial = useMemo(() => loadStoredProjects(), []);
  const [projects, setProjects] = useState<SolarProject[]>(initial.projects);
  const [activeProjectId, setActiveProjectId] = useState<string>(initial.activeId);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? projects[0],
    [projects, activeProjectId]
  );

  // UI state
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );

  // Auto-collapse Studio drawer when viewport shrinks to tablet or phone width
  useEffect(() => {
    let lastDesktop = window.innerWidth >= 1024;
    const onResize = () => {
      const isDesktop = window.innerWidth >= 1024;
      if (lastDesktop && !isDesktop) {
        setSidebarOpen(false);
      }
      lastDesktop = isDesktop;
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const [activeTab, setActiveTab] = useState<SidebarTab>('solar');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [toolMode, setToolMode] = useState<ToolMode>('select');
  const [transformMode, setTransformMode] = useState<TransformGizmoMode>('translate');
  const [snapEnabled, setSnapEnabled] = useState<boolean>(true);
  const [transformLiveLabel, setTransformLiveLabel] = useState<string | null>(null);
  const [undoStack, setUndoStack] = useState<SceneObject[][]>([]);
  const [redoStack, setRedoStack] = useState<SceneObject[][]>([]);
  const [showSunPath, setShowSunPath] = useState<boolean>(true);
  const [showSeasonalArcs, setShowSeasonalArcs] = useState<boolean>(false);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isLoadingOsm, setIsLoadingOsm] = useState<boolean>(false);
  const [groundLayer, setGroundLayer] = useState<GroundLayerStyle>('architectural');
  const [isLoadingTiles, setIsLoadingTiles] = useState<boolean>(false);
  const [modelsVersion, setModelsVersion] = useState<number>(0);
  const [pendingMarkerKind, setPendingMarkerKind] =
    useState<GardenMarkerKind>('tropical-sun');
  const [reportSnapshotUrl, setReportSnapshotUrl] = useState<string | null>(null);

  // Draw polygon state
  const [drawPoints, setDrawPoints] = useState<Vec2[]>([]);
  const [drawHeight, setDrawHeight] = useState<number>(4.5);

  // Solar analysis & 3D heatmap state
  const [viewMode, setViewMode] = useState<AppViewMode>('analyze');
  const [monthRange, setMonthRange] = useState<MonthRange>({ startMonth: 0, endMonth: 11 });
  const [heatmapTargetObjectId, setHeatmapTargetObjectId] = useState<string | null>(null);
  const [analysisMode, setAnalysisMode] = useState<SolarAnalysisMode>('full-day');
  const [analysis, setAnalysis] = useState<SolarAnalysisResult | null>(null);
  const [isComputingSolar, setIsComputingSolar] = useState<boolean>(false);
  const [showHeatmap, setShowHeatmap] = useState<boolean>(true);
  const [heatmapOpacity, setHeatmapOpacity] = useState<number>(0.84);
  const [heatmapMetric, setHeatmapMetric] = useState<HeatmapMetric>('irradiance-daily');
  const [heatmapSurfaces, setHeatmapSurfaces] = useState<HeatmapSurfaces>({
    terrain: true,
    roofs: true,
    facades: true,
  });
  const [pointInspection, setPointInspection] = useState<PointInspection | null>(null);

  // Toast & Modal Dialogs
  const [toast, setToast] = useState<string | null>(null);
  const helpDialogRef = useRef<HTMLDialogElement>(null);
  const reportDialogRef = useRef<HTMLDialogElement>(null);

  // Engine refs
  const viewportRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<SceneEngine | null>(null);
  const drawHeightRef = useRef(drawHeight);
  drawHeightRef.current = drawHeight;
  const pendingMarkerKindRef = useRef(pendingMarkerKind);
  pendingMarkerKindRef.current = pendingMarkerKind;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3400);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Persist projects to localStorage
  useEffect(() => {
    saveStoredProjects(projects, activeProjectId);
  }, [projects, activeProjectId]);

  // Helper to update active project immutably (optionally pushing current objects onto Undo stack)
  const updateActiveProject = useCallback(
    (updater: (prev: SolarProject) => SolarProject, recordUndo = false) => {
      setProjects((prevList) =>
        prevList.map((proj) => {
          if (proj.id !== activeProject.id) return proj;
          if (recordUndo) {
            setUndoStack((hist) => [...hist.slice(-24), proj.objects.map((o) => ({ ...o }))]);
            setRedoStack([]);
          }
          return { ...updater(proj), updatedAt: new Date().toISOString() };
        })
      );
    },
    [activeProject.id]
  );

  const handleUndo = useCallback(() => {
    setUndoStack((hist) => {
      if (hist.length === 0) return hist;
      const previous = hist[hist.length - 1];
      setProjects((prevList) =>
        prevList.map((proj) => {
          if (proj.id !== activeProject.id) return proj;
          setRedoStack((r) => [...r.slice(-24), proj.objects.map((o) => ({ ...o }))]);
          return { ...proj, objects: previous, updatedAt: new Date().toISOString() };
        })
      );
      showToast('Undid last 3D change');
      return hist.slice(0, -1);
    });
  }, [activeProject.id, showToast]);

  const handleRedo = useCallback(() => {
    setRedoStack((hist) => {
      if (hist.length === 0) return hist;
      const next = hist[hist.length - 1];
      setProjects((prevList) =>
        prevList.map((proj) => {
          if (proj.id !== activeProject.id) return proj;
          setUndoStack((u) => [...u.slice(-24), proj.objects.map((o) => ({ ...o }))]);
          return { ...proj, objects: next, updatedAt: new Date().toISOString() };
        })
      );
      showToast('Redid 3D change');
      return hist.slice(0, -1);
    });
  }, [activeProject.id, showToast]);

  // Computed astronomical solar metrics
  const sunPos = useMemo(
    () =>
      computeSolarPosition(
        activeProject.location.lat,
        activeProject.location.lng,
        activeProject.dateIso,
        activeProject.minutesOfDay,
        activeProject.location.tzOffsetHours
      ),
    [
      activeProject.location.lat,
      activeProject.location.lng,
      activeProject.location.tzOffsetHours,
      activeProject.dateIso,
      activeProject.minutesOfDay,
    ]
  );

  const daySummary = useMemo(
    () =>
      computeDaySolarSummary(
        activeProject.location.lat,
        activeProject.location.lng,
        activeProject.dateIso,
        activeProject.location.tzOffsetHours
      ),
    [
      activeProject.location.lat,
      activeProject.location.lng,
      activeProject.location.tzOffsetHours,
      activeProject.dateIso,
    ]
  );

  // Initialize Three.js SceneEngine once
  useEffect(() => {
    const container = viewportRef.current;
    if (!container) return;

    const engine = new SceneEngine(container, {
      onSelectObject: (id) => {
        setSelectedId(id);
        if (id) {
          setActiveTab('studio');
        }
      },
      onMoveObject: (id, x, z) => {
        setProjects((prevList) =>
          prevList.map((proj) => {
            if (proj.id !== activeProjectIdRef.current) return proj;
            setUndoStack((hist) => [...hist.slice(-24), proj.objects.map((o) => ({ ...o }))]);
            setRedoStack([]);
            return {
              ...proj,
              objects: proj.objects.map((o) => (o.id === id ? { ...o, x, z } : o)),
              updatedAt: new Date().toISOString(),
            };
          })
        );
      },
      onTransformObject: (id, patch: ObjectTransformPatch) => {
        setProjects((prevList) =>
          prevList.map((proj) => {
            if (proj.id !== activeProjectIdRef.current) return proj;
            setUndoStack((hist) => [...hist.slice(-24), proj.objects.map((o) => ({ ...o }))]);
            setRedoStack([]);
            return {
              ...proj,
              objects: proj.objects.map((o) => (o.id === id ? { ...o, ...patch } : o)),
              updatedAt: new Date().toISOString(),
            };
          })
        );
      },
      onTransformLiveLabel: (label) => {
        setTransformLiveLabel(label);
      },
      onPolygonPointsChange: (pts) => {
        setDrawPoints(pts);
      },
      onPolygonComplete: (pts) => {
        if (pts.length < 3) return;
        let cx = 0;
        let cz = 0;
        let minX = Infinity;
        let maxX = -Infinity;
        let minZ = Infinity;
        let maxZ = -Infinity;
        for (const p of pts) {
          cx += p.x;
          cz += p.z;
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.z < minZ) minZ = p.z;
          if (p.z > maxZ) maxZ = p.z;
        }
        cx /= pts.length;
        cz /= pts.length;
        const localFootprint = pts.map((p) => ({
          x: Number((p.x - cx).toFixed(2)),
          z: Number((p.z - cz).toFixed(2)),
        }));
        const newObj: SceneObject = {
          id: `poly-${Date.now()}`,
          name: 'Custom Extruded Shape',
          kind: 'polygon',
          x: Number(cx.toFixed(2)),
          y: 0,
          z: Number(cz.toFixed(2)),
          width: Number(Math.max(1, maxX - minX).toFixed(1)),
          depth: Number(Math.max(1, maxZ - minZ).toFixed(1)),
          height: drawHeightRef.current,
          rotationDeg: 0,
          color: '#ecebe6',
          visible: true,
          category: 'custom',
          footprint: localFootprint,
        };
        setProjects((prevList) =>
          prevList.map((proj) =>
            proj.id === activeProjectIdRef.current
              ? {
                  ...proj,
                  objects: [...proj.objects, newObj],
                  updatedAt: new Date().toISOString(),
                }
              : proj
          )
        );
        setSelectedId(newObj.id);
        setToolMode('select');
        setActiveTab('studio');
        showToast('Custom 3D polygon extruded');
      },
      onInspectPoint: (inspection) => {
        setPointInspection(inspection);
      },
      onPlaceMarker: (x, z) => {
        const kind = pendingMarkerKindRef.current;
        const preset = GARDEN_MARKER_PRESETS[kind];
        const marker: GardenMarker = {
          id: `mk-${Date.now()}`,
          name: preset.shortTag,
          kind,
          x,
          z,
          preferredZones: preset.preferredZones,
        };
        setProjects((prevList) =>
          prevList.map((proj) =>
            proj.id === activeProjectIdRef.current
              ? {
                  ...proj,
                  markers: [...(proj.markers ?? []), marker],
                  updatedAt: new Date().toISOString(),
                }
              : proj
          )
        );
        setToolMode('select');
        showToast(`Placed ${preset.shortTag} marker at (${x}m, ${z}m)`);
      },
    });

    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, [showToast]);

  const activeProjectIdRef = useRef(activeProject.id);
  activeProjectIdRef.current = activeProject.id;

  // Sync garden bounds
  useEffect(() => {
    engineRef.current?.setGardenBounds(activeProject.gardenBounds);
  }, [activeProject.gardenBounds]);

  // Hydrate previously uploaded 3D models from IndexedDB on startup
  useEffect(() => {
    let cancelled = false;
    hydrateStoredCustomModels().then((count) => {
      if (!cancelled && count > 0) {
        setModelsVersion((v) => v + 1);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Sync objects & selection
  useEffect(() => {
    engineRef.current?.syncObjects(activeProject.objects, selectedId);
  }, [activeProject.objects, selectedId, modelsVersion]);

  // Sync garden plan markers
  useEffect(() => {
    engineRef.current?.syncGardenMarkers(activeProject.markers ?? []);
  }, [activeProject.markers]);

  // Load real Map / Satellite tiles when user switches ground layer or location
  useEffect(() => {
    let cancelled = false;
    if (groundLayer === 'architectural') {
      engineRef.current?.setGroundMap(null);
      return;
    }
    setIsLoadingTiles(true);
    fetchGroundMapTiles(
      activeProject.location.lat,
      activeProject.location.lng,
      groundLayer
    )
      .then((stitched) => {
        if (cancelled) return;
        if (stitched) {
          engineRef.current?.setGroundMap(stitched);
          showToast(
            groundLayer === 'satellite'
              ? 'Satellite imagery layer loaded'
              : 'Street map layer loaded'
          );
        } else {
          engineRef.current?.setGroundMap(null);
          setGroundLayer('architectural');
          showToast('Map tiles unavailable offline — using architectural base');
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingTiles(false);
      });
    return () => {
      cancelled = true;
    };
  }, [groundLayer, activeProject.location.lat, activeProject.location.lng, showToast]);

  // Sync sun lighting & path arcs
  useEffect(() => {
    engineRef.current?.updateSun(
      activeProject.location.lat,
      activeProject.location.lng,
      activeProject.dateIso,
      activeProject.minutesOfDay,
      activeProject.location.tzOffsetHours,
      showSunPath,
      showSeasonalArcs
    );
  }, [
    activeProject.location.lat,
    activeProject.location.lng,
    activeProject.location.tzOffsetHours,
    activeProject.dateIso,
    activeProject.minutesOfDay,
    showSunPath,
    showSeasonalArcs,
  ]);

  // Sync tool mode & 3D gizmo settings
  useEffect(() => {
    engineRef.current?.setToolMode(toolMode);
  }, [toolMode]);

  useEffect(() => {
    engineRef.current?.setTransformMode(transformMode);
  }, [transformMode]);

  useEffect(() => {
    engineRef.current?.setSnapEnabled(snapEnabled);
  }, [snapEnabled]);

  // Sync heatmap overlay visibility, metric & active 3D surfaces
  useEffect(() => {
    engineRef.current?.setHeatmapVisibility(
      showHeatmap,
      heatmapOpacity,
      heatmapMetric,
      heatmapSurfaces
    );
  }, [showHeatmap, heatmapOpacity, heatmapMetric, heatmapSurfaces, analysis]);

  // Sync VISUALIZE / ANALYZE mode, J-D month range, and optional single 3D object heatmap target
  useEffect(() => {
    engineRef.current?.setAnalyzeConfig(viewMode, monthRange, heatmapTargetObjectId);
  }, [viewMode, monthRange, heatmapTargetObjectId, analysis]);

  // Day time-lapse animation loop
  useEffect(() => {
    if (!isPlaying) return;
    const interval = window.setInterval(() => {
      updateActiveProject((proj) => {
        const next = (proj.minutesOfDay + 8) % 1440;
        return { ...proj, minutesOfDay: next };
      });
    }, 65);
    return () => window.clearInterval(interval);
  }, [isPlaying, updateActiveProject]);

  // Auto-run initial Solar Exposure Map once on first mount so the Garden Project analysis is ready immediately
  const hasAutoAnalyzed = useRef(false);
  useEffect(() => {
    if (hasAutoAnalyzed.current) return;
    const timer = window.setTimeout(() => {
      if (!engineRef.current || hasAutoAnalyzed.current) return;
      hasAutoAnalyzed.current = true;
      const res = engineRef.current.runSolarAnalysis({
        lat: activeProject.location.lat,
        lng: activeProject.location.lng,
        dateIso: activeProject.dateIso,
        tzOffsetHours: activeProject.location.tzOffsetHours,
        bounds: activeProject.gardenBounds,
        mode: 'full-day',
        objects: activeProject.objects,
        gridSize: 32,
      });
      setAnalysis(res);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [activeProject]);

  // ---- Handlers ----

  const handleSelectLocation = (loc: LocationInfo) => {
    updateActiveProject((proj) => ({ ...proj, location: loc }));
    setAnalysis(null);
    setShowHeatmap(false);
    setPointInspection(null);
    showToast(`Location moved to ${loc.name}`);
  };

  const handleLoadOsmBuildings = async () => {
    setIsLoadingOsm(true);
    try {
      const { objects: osmObjs, source } = await fetchNearbyOsmBuildings(
        activeProject.location.lat,
        activeProject.location.lng,
        70
      );
      if (source === 'osm' && osmObjs.length > 0) {
        updateActiveProject((proj) => ({
          ...proj,
          // Keep user's custom/vegetation objects, replace previous OSM buildings
          objects: [
            ...proj.objects.filter((o) => o.kind !== 'osm-building'),
            ...osmObjs,
          ],
        }));
        showToast(`Loaded ${osmObjs.length} OpenStreetMap 3D buildings`);
      } else {
        showToast('No OSM building footprints found here (or offline) — keeping current scene');
      }
    } finally {
      setIsLoadingOsm(false);
    }
  };

  const handleJumpNow = () => {
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const mins = now.getHours() * 60 + now.getMinutes();
    setIsPlaying(false);
    updateActiveProject((proj) => ({
      ...proj,
      dateIso: `${yyyy}-${mm}-${dd}`,
      minutesOfDay: mins,
    }));
    showToast('Set to current date and time');
  };

  const handleAddPreset = (
    kind: 'cuboid' | 'cylinder' | 'roof' | 'tree',
    subStyle?: RoofStyle | TreeStyle
  ) => {
    const jitter = () => Number(((Math.random() - 0.5) * 6).toFixed(1));
    const id = `${kind}-${Date.now()}`;
    let newObj: SceneObject;

    if (kind === 'cuboid') {
      newObj = {
        id,
        name: 'New Structure',
        kind: 'cuboid',
        x: jitter(),
        y: 0,
        z: jitter(),
        width: 6,
        depth: 5,
        height: 4.2,
        rotationDeg: 0,
        color: '#ecebe6',
        visible: true,
        category: 'property',
      };
    } else if (kind === 'cylinder') {
      newObj = {
        id,
        name: 'Cylinder Pavilion',
        kind: 'cylinder',
        x: jitter(),
        y: 0,
        z: jitter(),
        width: 4,
        depth: 4,
        height: 3.6,
        rotationDeg: 0,
        color: '#d9c5a3',
        visible: true,
        category: 'property',
      };
    } else if (kind === 'roof') {
      const style = (subStyle as RoofStyle) || 'gable';
      const selected = activeProject.objects.find((o) => o.id === selectedId);
      const snapToBox = selected && (selected.kind === 'cuboid' || selected.kind === 'cylinder');
      newObj = {
        id,
        name: `${style.charAt(0).toUpperCase() + style.slice(1)} Roof`,
        kind: 'roof',
        roofStyle: style,
        x: snapToBox ? selected.x : jitter(),
        y: snapToBox ? selected.y + selected.height : 0,
        z: snapToBox ? selected.z : jitter(),
        width: snapToBox ? Number((selected.width + 0.6).toFixed(1)) : 8,
        depth: snapToBox ? Number((selected.depth + 0.6).toFixed(1)) : 6,
        height: 2.4,
        rotationDeg: snapToBox ? selected.rotationDeg : 0,
        color: '#b56345',
        visible: true,
        category: 'property',
      };
    } else {
      const style = (subStyle as TreeStyle) || 'broadleaf';
      const labels: Record<TreeStyle, string> = {
        broadleaf: 'Shade Tree',
        palm: 'Tropical Palm',
        conifer: 'Pine Tree',
        hedge: 'Garden Hedge',
      };
      newObj = {
        id,
        name: labels[style],
        kind: 'tree',
        treeStyle: style,
        x: jitter(),
        y: 0,
        z: jitter(),
        width: style === 'hedge' ? 8 : style === 'palm' ? 4.8 : 5.8,
        depth: style === 'hedge' ? 1.8 : style === 'palm' ? 4.8 : 5.8,
        height: style === 'hedge' ? 2.0 : style === 'palm' ? 8.2 : 7.4,
        rotationDeg: 0,
        color: style === 'conifer' ? '#2f5f3b' : '#3f7d3a',
        visible: true,
        category: 'vegetation',
      };
    }

    updateActiveProject(
      (proj) => ({
        ...proj,
        objects: [...proj.objects, newObj],
      }),
      true
    );
    setSelectedId(newObj.id);
    showToast(`Added ${newObj.name} — drag 3D arrows to position`);
  };

  const handleUploadModel = async (file: File, replaceSelectedId?: string) => {
    const entry = await loadCustomModelFile(file);
    setModelsVersion((v) => v + 1);

    if (replaceSelectedId) {
      updateActiveProject((proj) => ({
        ...proj,
        objects: proj.objects.map((o) =>
          o.id === replaceSelectedId
            ? {
                ...o,
                name: `${entry.name} (Replaced)`,
                kind: 'custom-model',
                customModelId: entry.id,
                customModelName: entry.name,
                footprint: undefined,
                visible: true,
              }
            : o
        ),
      }));
      showToast(`Replaced object with ${entry.name}`);
      return;
    }

    // If the active project already has a missing custom-model with the same name
    // (e.g., from an older JSON without embedded binaries), relink it and preserve
    // its saved coordinates, dimensions, and rotation.
    const targetNorm = entry.name.trim().toLowerCase();
    const missingMatch = activeProject.objects.find((o) => {
      if (o.kind !== 'custom-model') return false;
      const isMissing = !o.customModelId || !hasUploadedModel(o.customModelId);
      if (!isMissing) return false;
      const objNameNorm = (o.customModelName ?? o.name).replace(/\s*\(Replaced\)$/i, '').trim().toLowerCase();
      return objNameNorm === targetNorm || o.name.trim().toLowerCase() === targetNorm;
    });

    if (missingMatch) {
      updateActiveProject((proj) => ({
        ...proj,
        objects: proj.objects.map((o) =>
          o.id === missingMatch.id
            ? {
                ...o,
                customModelId: entry.id,
                customModelName: entry.name,
                visible: true,
              }
            : o
        ),
      }));
      setSelectedId(missingMatch.id);
      showToast(`Relinked "${entry.name}" keeping saved coordinates and rotation`);
      return;
    }

    const newObj: SceneObject = {
      id: `custom-${Date.now()}`,
      name: entry.name,
      kind: 'custom-model',
      x: 0,
      y: 0,
      z: 0,
      width: entry.naturalSize.width,
      depth: entry.naturalSize.depth,
      height: entry.naturalSize.height,
      rotationDeg: 0,
      color: '#dcd9d0',
      visible: true,
      category: 'custom',
      customModelId: entry.id,
      customModelName: entry.name,
    };
    updateActiveProject((proj) => ({
      ...proj,
      objects: [...proj.objects, newObj],
    }));
    setSelectedId(newObj.id);
    showToast(`Imported 3D model "${entry.name}"`);
  };

  const handleUpdateObject = (id: string, patch: Partial<SceneObject>) => {
    updateActiveProject((proj) => ({
      ...proj,
      objects: proj.objects.map((o) => (o.id === id ? { ...o, ...patch } : o)),
    }));
  };

  const handleReplaceObjectWithKind = (
    id: string,
    kind: 'cuboid' | 'cylinder' | 'roof' | 'tree',
    subStyle?: RoofStyle | TreeStyle
  ) => {
    updateActiveProject((proj) => ({
      ...proj,
      objects: proj.objects.map((o) => {
        if (o.id !== id) return o;
        return {
          ...o,
          kind,
          footprint: undefined,
          customModelId: undefined,
          roofStyle: kind === 'roof' ? ((subStyle as RoofStyle) ?? 'gable') : undefined,
          treeStyle: kind === 'tree' ? ((subStyle as TreeStyle) ?? 'broadleaf') : undefined,
          color: kind === 'tree' ? '#3f7d3a' : o.color,
          category: kind === 'tree' ? 'vegetation' : o.category,
        };
      }),
    }));
    showToast('Object replaced with new 3D shape');
  };

  const handleDuplicateObject = (id: string) => {
    const src = activeProject.objects.find((o) => o.id === id);
    if (!src) return;
    const copy: SceneObject = {
      ...src,
      id: `${src.kind}-${Date.now()}`,
      name: `${src.name} Copy`,
      x: Number((src.x + 2.5).toFixed(1)),
      z: Number((src.z + 2.5).toFixed(1)),
    };
    updateActiveProject(
      (proj) => ({
        ...proj,
        objects: [...proj.objects, copy],
      }),
      true
    );
    setSelectedId(copy.id);
    showToast(`Duplicated ${src.name}`);
  };

  const handleDeleteObject = (id: string) => {
    updateActiveProject(
      (proj) => ({
        ...proj,
        objects: proj.objects.filter((o) => o.id !== id),
      }),
      true
    );
    if (selectedId === id) setSelectedId(null);
    showToast('Object removed');
  };

  const handleToggleCategoryVisibility = (
    category: 'property' | 'neighbor' | 'vegetation',
    visible: boolean
  ) => {
    updateActiveProject((proj) => ({
      ...proj,
      objects: proj.objects.map((o) => {
        const match =
          category === 'property'
            ? o.category === 'property' || o.category === 'custom'
            : o.category === category;
        return match ? { ...o, visible } : o;
      }),
    }));
  };

  const handleRunSolarAnalysis = (mode: SolarAnalysisMode) => {
    if (!engineRef.current) return;
    setAnalysisMode(mode);
    setIsComputingSolar(true);
    setPointInspection(null);
    if (mode === 'seasonal') {
      setShowSeasonalArcs(true);
    }

    // Yield one frame so loading state paints cleanly before raycasting
    window.setTimeout(() => {
      if (!engineRef.current) return;
      const result = engineRef.current.runSolarAnalysis({
        lat: activeProject.location.lat,
        lng: activeProject.location.lng,
        dateIso: activeProject.dateIso,
        tzOffsetHours: activeProject.location.tzOffsetHours,
        bounds: activeProject.gardenBounds,
        mode,
        objects: activeProject.objects,
        gridSize: 34,
      });
      setAnalysis(result);
      setShowHeatmap(true);
      setIsComputingSolar(false);
      showToast('Solar Exposure Map updated');
    }, 30);
  };

  const handleViewModeChange = (mode: AppViewMode) => {
    setViewMode(mode);
    if (mode === 'analyze') {
      setShowHeatmap(true);
      setToolMode('select');
      if (heatmapMetric === 'garden-zones') {
        setHeatmapMetric('irradiance-daily');
      }
      if (!analysis) {
        handleRunSolarAnalysis('full-day');
      }
      showToast('Analyze mode — click any 3D surface to inspect solar potential');
    } else {
      setShowHeatmap(false);
      setHeatmapTargetObjectId(null);
      setPointInspection(null);
      showToast('Visualize mode — real-time 3D shadows & editing');
    }
  };

  const handleAnalyzeSpecificObject = (objId: string) => {
    setSelectedId(objId);
    setViewMode('analyze');
    setHeatmapTargetObjectId(objId);
    setHeatmapMetric('irradiance-daily');
    setShowHeatmap(true);
    setToolMode('select');
    if (window.innerWidth < 1024) {
      setSidebarOpen(false);
    }
    const obj = activeProject.objects.find((o) => o.id === objId);
    showToast(`Applied 3D solar heatmap to "${obj?.name ?? '3D Object'}"`);
  };

  const handleCaptureSnapshot = () => {
    if (!engineRef.current) return;
    const dataUrl = engineRef.current.captureScreenshot();
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = `sombra-solar-${activeProject.dateIso}.png`;
    link.click();
    showToast('PNG snapshot downloaded');
  };

  const handleSelectGroundLayer = (layer: GroundLayerStyle) => {
    setGroundLayer(layer);
  };

  const handleDeleteMarker = (id: string) => {
    updateActiveProject((proj) => ({
      ...proj,
      markers: (proj.markers ?? []).filter((m) => m.id !== id),
    }));
    showToast('Garden marker removed');
  };

  const handleOpenReport = () => {
    if (engineRef.current) {
      setReportSnapshotUrl(engineRef.current.captureScreenshot());
    }
    reportDialogRef.current?.showModal();
  };

  const evaluatedMarkers = useMemo<EvaluatedMarker[]>(() => {
    const list = activeProject.markers ?? [];
    return list.map((marker) => {
      if (!analysis) {
        return {
          marker,
          totalHours: null,
          morningHours: null,
          afternoonHours: null,
          zone: null,
          isIdeal: null,
        };
      }
      const { minX, maxX, minZ, maxZ } = analysis.bounds;
      if (
        marker.x < minX ||
        marker.x > maxX ||
        marker.z < minZ ||
        marker.z > maxZ
      ) {
        return {
          marker,
          totalHours: null,
          morningHours: null,
          afternoonHours: null,
          zone: null,
          isIdeal: null,
        };
      }
      const n = analysis.gridSize;
      const ix = Math.max(
        0,
        Math.min(n - 1, Math.floor(((marker.x - minX) / (maxX - minX)) * n))
      );
      const iz = Math.max(
        0,
        Math.min(n - 1, Math.floor(((marker.z - minZ) / (maxZ - minZ)) * n))
      );
      const sample = analysis.samples[iz * n + ix];
      return {
        marker,
        totalHours: sample.totalHours,
        morningHours: sample.morningHours,
        afternoonHours: sample.afternoonHours,
        zone: sample.zone,
        isIdeal: marker.preferredZones.includes(sample.zone),
      };
    });
  }, [activeProject.markers, analysis]);

  // Multi-Project handlers
  const handleSelectProject = (id: string) => {
    setActiveProjectId(id);
    setSelectedId(null);
    setAnalysis(null);
    setShowHeatmap(false);
    setPointInspection(null);
    setIsPlaying(false);
    showToast('Switched active project');
  };

  const handleCreateProject = (name: string) => {
    const newProj: SolarProject = {
      id: `proj-${Date.now()}`,
      name,
      description: 'Custom 3D sunlight and shadow study',
      location: activeProject.location ?? BUILTIN_LOCATIONS[0],
      dateIso: new Date().toISOString().slice(0, 10),
      minutesOfDay: 10 * 60,
      gardenBounds: { minX: -22, maxX: 22, minZ: -20, maxZ: 22 },
      objects: [
        {
          id: `house-${Date.now()}`,
          name: 'Main House',
          kind: 'cuboid',
          x: -4,
          y: 0,
          z: 6,
          width: 12,
          depth: 8,
          height: 5.5,
          rotationDeg: 0,
          color: '#ecebe6',
          visible: true,
          category: 'property',
        },
      ],
      updatedAt: new Date().toISOString(),
    };
    setProjects((prev) => [newProj, ...prev]);
    setActiveProjectId(newProj.id);
    setSelectedId(null);
    setAnalysis(null);
    setShowHeatmap(false);
    showToast(`Created project "${name}"`);
  };

  const handleDuplicateProject = (id: string) => {
    const src = projects.find((p) => p.id === id);
    if (!src) return;
    const dup: SolarProject = {
      ...src,
      id: `proj-${Date.now()}`,
      name: `${src.name} (Copy)`,
      objects: src.objects.map((o) => ({ ...o })),
      updatedAt: new Date().toISOString(),
    };
    setProjects((prev) => [dup, ...prev]);
    setActiveProjectId(dup.id);
    showToast(`Duplicated "${src.name}"`);
  };

  const handleDeleteProject = (id: string) => {
    if (projects.length <= 1) return;
    const remaining = projects.filter((p) => p.id !== id);
    setProjects(remaining);
    if (activeProjectId === id) {
      setActiveProjectId(remaining[0].id);
      setSelectedId(null);
    }
    showToast('Project deleted');
  };

  const handleExportProject = (proj: SolarProject) => {
    const { embeddedModels, missingCount } = exportEmbeddedModelsForProject(proj.objects);
    const payload =
      embeddedModels.length > 0 ? { ...proj, embeddedModels } : proj;

    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${proj.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);

    if (missingCount > 0) {
      showToast(
        `Project exported (${missingCount} missing 3D model file(s) not embedded)`
      );
    } else if (embeddedModels.length > 0) {
      showToast(
        `Project exported with ${embeddedModels.length} embedded 3D model(s)`
      );
    } else {
      showToast('Project exported as JSON');
    }
  };

  const handleImportProjectFile = async (file: File) => {
    if (file.size > 40 * 1024 * 1024) {
      throw new Error('Project file is too large (max 40 MB).');
    }
    const text = await file.text();
    const parsed = JSON.parse(text);
    const clean = sanitizeProject(parsed);
    if (!clean) {
      throw new Error('Invalid project file structure.');
    }

    const embeddedModels = sanitizeEmbeddedModels(parsed);
    let restoredCount = 0;
    if (embeddedModels.length > 0) {
      restoredCount = await importEmbeddedModels(embeddedModels);
      setModelsVersion((v) => v + 1);
    }

    const missingModels = clean.objects.filter(
      (o) =>
        o.kind === 'custom-model' &&
        (!o.customModelId || !hasUploadedModel(o.customModelId))
    ).length;

    clean.id = `proj-import-${Date.now()}`;
    setProjects((prev) => [clean, ...prev]);
    setActiveProjectId(clean.id);
    setSelectedId(null);
    setAnalysis(null);
    setShowHeatmap(false);

    if (missingModels > 0) {
      showToast(
        `Imported "${clean.name}" — re-upload ${missingModels} missing .glb/.obj to restore (coordinates kept)`
      );
    } else if (restoredCount > 0) {
      showToast(`Imported "${clean.name}" with ${restoredCount} 3D model(s)`);
    } else {
      showToast(`Imported project "${clean.name}"`);
    }
  };

  const selectedObject = useMemo(
    () => activeProject.objects.find((o) => o.id === selectedId) ?? null,
    [activeProject.objects, selectedId]
  );

  // 3D Editor Keyboard Shortcuts (G=Move, R=Rotate, S=Resize, Esc=Deselect, Del=Delete, Cmd/Ctrl+Z/D)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();

      if (mod && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (mod && key === 'd' && selectedId) {
        e.preventDefault();
        handleDuplicateObject(selectedId);
        return;
      }
      if (key === 'g') {
        setToolMode('select');
        setTransformMode('translate');
      } else if (key === 'r') {
        setToolMode('select');
        setTransformMode('rotate');
      } else if (key === 's') {
        setToolMode('select');
        setTransformMode('scale');
      } else if (key === 'escape') {
        setSelectedId(null);
        setToolMode('select');
      } else if ((key === 'delete' || key === 'backspace') && selectedId) {
        e.preventDefault();
        handleDeleteObject(selectedId);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedId, handleUndo, handleRedo]);

  const neighborsVisible = useMemo(
    () => activeProject.objects.some((o) => o.category === 'neighbor' && o.visible),
    [activeProject.objects]
  );

  return (
    <div className="app-shell">
      {/* Full-viewport interactive 3D WebGL Canvas */}
      <main className="viewport-stage" aria-label="Interactive 3D sunlight and shadow map">
        <div ref={viewportRef} className="webgl-mount" />

        {/* Floating VISUALIZE / ANALYZE Switcher + J-D Month Range Slider (picture-1.png) */}
        <div className={`analyze-dock-wrap ${sidebarOpen ? 'drawer-shifted' : ''}`}>
          <AnalyzeModeCard
            viewMode={viewMode}
            monthRange={monthRange}
            selectedObject={selectedObject}
            targetObjectId={heatmapTargetObjectId}
            pointInspection={pointInspection}
            onViewModeChange={handleViewModeChange}
            onMonthRangeChange={(range) => {
              setMonthRange(range);
              setPointInspection(null);
            }}
            onToggleTargetObjectOnly={(objId) => {
              setHeatmapTargetObjectId(objId);
              showToast(
                objId
                  ? '3D heatmap focused on selected object'
                  : '3D heatmap applied to all scene surfaces'
              );
            }}
            onClearInspection={() => setPointInspection(null)}
          />
        </div>

        {/* Floating SolidCraft-style 3D Transform HUD when an object is selected in Visualize mode */}
        {selectedObject &&
          viewMode === 'visualize' &&
          toolMode !== 'draw-polygon' &&
          toolMode !== 'inspect-point' &&
          toolMode !== 'place-marker' && (
            <TransformHud
              selectedObject={selectedObject}
              transformMode={transformMode}
              snapEnabled={snapEnabled}
              liveLabel={transformLiveLabel}
              canUndo={undoStack.length > 0}
              canRedo={redoStack.length > 0}
              onTransformModeChange={(m) => {
                setToolMode('select');
                setTransformMode(m);
              }}
              onToggleSnap={() => {
                setSnapEnabled((v) => {
                  showToast(!v ? 'Grid snap enabled (0.5m / 15°)' : 'Free transform enabled');
                  return !v;
                });
              }}
              onDropToGround={() => {
                updateActiveProject(
                  (proj) => ({
                    ...proj,
                    objects: proj.objects.map((o) =>
                      o.id === selectedObject.id ? { ...o, y: 0 } : o
                    ),
                  }),
                  true
                );
                showToast('Dropped to ground level');
              }}
              onAnalyzeSelectedObject={() => handleAnalyzeSpecificObject(selectedObject.id)}
              onUndo={handleUndo}
              onRedo={handleRedo}
              onDuplicate={() => handleDuplicateObject(selectedObject.id)}
              onDelete={() => handleDeleteObject(selectedObject.id)}
              onDeselect={() => setSelectedId(null)}
            />
          )}

        {/* Active Tool Status Pill */}
        {toolMode === 'draw-polygon' && (
          <div className="mode-banner" role="status">
            <span>
              <strong>Draw Mode:</strong> Click ground to place corners ({drawPoints.length}).
              Double-click to extrude.
            </span>
            <button
              type="button"
              className="banner-btn"
              disabled={drawPoints.length < 3}
              onClick={() => engineRef.current?.finishDrawPolygon()}
            >
              Finish
            </button>
            <button
              type="button"
              className="banner-btn ghost"
              onClick={() => {
                engineRef.current?.clearDrawPolygon();
                setToolMode('select');
              }}
            >
              Cancel
            </button>
          </div>
        )}

        {toolMode === 'inspect-point' && (
          <div className="mode-banner" role="status">
            <span>
              <strong>Solar Probe Active:</strong> Click anywhere on the colored garden map to
              inspect exact daily &amp; morning/afternoon sunlight hours.
            </span>
            <button
              type="button"
              className="banner-btn ghost"
              onClick={() => setToolMode('select')}
            >
              Done
            </button>
          </div>
        )}

        {toolMode === 'place-marker' && (
          <div className="mode-banner" role="status">
            <span>
              <strong>Place Marker:</strong> Click anywhere in your garden to place{' '}
              <em>{GARDEN_MARKER_PRESETS[pendingMarkerKind].label}</em>.
            </span>
            <button
              type="button"
              className="banner-btn ghost"
              onClick={() => setToolMode('select')}
            >
              Cancel
            </button>
          </div>
        )}

        {/* Floating 3D Solar Heatmap Legend (Irradiance / Live W/m² / Shadow Impact / Garden Zones) */}
        {analysis && showHeatmap && (
          <aside className="map-legend" aria-label="3D solar heatmap legend">
            {heatmapMetric === 'garden-zones' ? (
              <>
                <div className="legend-title">Garden Solar Zones</div>
                <div className="legend-items">
                  {ZONE_KEYS.map((z) => (
                    <div key={z} className="legend-item">
                      <span
                        className="legend-swatch"
                        style={{ backgroundColor: EXPOSURE_ZONE_META[z].color }}
                      />
                      <span>{EXPOSURE_ZONE_META[z].shortLabel}</span>
                      <strong>{analysis.zonePercentages[z]}%</strong>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <>
                <div className="legend-title">
                  {heatmapMetric === 'irradiance-live'
                    ? 'Live Solar Irradiance (W/m²)'
                    : heatmapMetric === 'shadow-impact'
                      ? 'Shadow Impact (% Shaded)'
                      : 'Solar Irradiance (kWh/m²/day)'}
                </div>
                <div
                  className={`thermal-scale-bar ${
                    heatmapMetric === 'shadow-impact' ? 'is-shadow' : ''
                  }`}
                  aria-hidden="true"
                />
                <div className="thermal-scale-ticks">
                  {heatmapMetric === 'irradiance-live' ? (
                    <>
                      <span>0</span>
                      <span>450</span>
                      <span>950+ W/m²</span>
                    </>
                  ) : heatmapMetric === 'shadow-impact' ? (
                    <>
                      <span>0% Sun</span>
                      <span>50%</span>
                      <span>100% Shade</span>
                    </>
                  ) : (
                    <>
                      <span>0</span>
                      <span>3.8</span>
                      <span>7.5+ kWh</span>
                    </>
                  )}
                </div>
                <div className="legend-surfaces-tag">
                  {[
                    heatmapSurfaces.facades ? 'Facades' : null,
                    heatmapSurfaces.roofs ? 'Roofs' : null,
                    heatmapSurfaces.terrain ? 'Terrain' : null,
                  ]
                    .filter(Boolean)
                    .join(' · ') || 'No surfaces'}
                </div>
              </>
            )}
          </aside>
        )}

        {/* Floating Help button */}
        <button
          type="button"
          className="help-fab"
          aria-label="Open quick guide"
          title="Controls & Garden Project Guide"
          onClick={() => helpDialogRef.current?.showModal()}
        >
          <HelpCircle size={18} />
        </button>
      </main>

      {/* Top Navigation & Search Bar */}
      <TopBar
        location={activeProject.location}
        onSelectLocation={handleSelectLocation}
        onLoadOsmBuildings={handleLoadOsmBuildings}
        isLoadingOsm={isLoadingOsm}
        toolMode={toolMode}
        onToolModeChange={setToolMode}
        transformMode={transformMode}
        onTransformModeChange={setTransformMode}
        showSunPath={showSunPath}
        onToggleSunPath={() => setShowSunPath((v) => !v)}
        onCameraPreset={(p) => engineRef.current?.setCameraPreset(p)}
        onCaptureSnapshot={handleCaptureSnapshot}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        hasHeatmap={analysis !== null}
        showHeatmap={showHeatmap}
        onToggleHeatmapQuick={() => {
          handleViewModeChange(viewMode === 'analyze' ? 'visualize' : 'analyze');
        }}
        groundLayer={groundLayer}
        isLoadingTiles={isLoadingTiles}
        onSelectGroundLayer={handleSelectGroundLayer}
      />

      {/* Collapsible Right Studio & Solar Analysis Drawer */}
      <aside
        className={`studio-drawer ${sidebarOpen ? 'is-open' : ''}`}
        aria-label="3D Studio and Solar Analysis"
      >
        <div className="drawer-header">
          <div className="drawer-tabs" role="tablist" aria-label="Workspace tools">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'solar'}
              className={`drawer-tab ${activeTab === 'solar' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('solar')}
            >
              <SunMedium size={14} />
              <span>{t('tabSolar')}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'studio'}
              className={`drawer-tab ${activeTab === 'studio' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('studio')}
            >
              <PencilRuler size={14} />
              <span>{t('tabStudio')}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'objects'}
              className={`drawer-tab ${activeTab === 'objects' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('objects')}
            >
              <Layers size={14} />
              <span>{t('tabLayers')}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'projects'}
              className={`drawer-tab ${activeTab === 'projects' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('projects')}
            >
              <FolderKanban size={14} />
              <span>{t('tabProjects')}</span>
            </button>
          </div>
          <button
            type="button"
            className="drawer-close-btn"
            aria-label={t('close')}
            onClick={() => setSidebarOpen(false)}
          >
            <X size={16} />
          </button>
        </div>

        <div className="drawer-body">
          {activeTab === 'solar' && (
            <SolarAnalysisPanel
              analysis={analysis}
              analysisMode={analysisMode}
              isComputing={isComputingSolar}
              showHeatmap={showHeatmap}
              heatmapOpacity={heatmapOpacity}
              heatmapMetric={heatmapMetric}
              heatmapSurfaces={heatmapSurfaces}
              showSeasonalArcs={showSeasonalArcs}
              pointInspection={pointInspection}
              isInspectMode={toolMode === 'inspect-point'}
              isPlaceMarkerMode={toolMode === 'place-marker'}
              pendingMarkerKind={pendingMarkerKind}
              evaluatedMarkers={evaluatedMarkers}
              neighborsVisible={neighborsVisible}
              onRunAnalysis={handleRunSolarAnalysis}
              onToggleHeatmap={setShowHeatmap}
              onHeatmapOpacityChange={setHeatmapOpacity}
              onHeatmapMetricChange={setHeatmapMetric}
              onToggleHeatmapSurface={(key) =>
                setHeatmapSurfaces((prev) => ({ ...prev, [key]: !prev[key] }))
              }
              onToggleSeasonalArcs={() => setShowSeasonalArcs((v) => !v)}
              onToggleInspectMode={() =>
                setToolMode((m) => (m === 'inspect-point' ? 'select' : 'inspect-point'))
              }
              onPendingMarkerKindChange={setPendingMarkerKind}
              onTogglePlaceMarkerMode={() => {
                setToolMode((m) => {
                  const next = m === 'place-marker' ? 'select' : 'place-marker';
                  if (next === 'place-marker' && window.innerWidth < 1024) {
                    setSidebarOpen(false);
                  }
                  return next;
                });
              }}
              onDeleteMarker={handleDeleteMarker}
              onOpenReport={handleOpenReport}
              onQuickJumpTime={(mins) => {
                setIsPlaying(false);
                updateActiveProject((p) => ({ ...p, minutesOfDay: mins }));
              }}
              onToggleNeighbors={() =>
                handleToggleCategoryVisibility('neighbor', !neighborsVisible)
              }
            />
          )}

          {(activeTab === 'studio' || activeTab === 'objects') && (
            <StudioPanel
              mode={activeTab}
              objects={activeProject.objects}
              selectedObject={selectedObject}
              toolMode={toolMode}
              transformMode={transformMode}
              onTransformModeChange={(m) => {
                setToolMode('select');
                setTransformMode(m);
              }}
              drawPoints={drawPoints}
              drawHeight={drawHeight}
              onDrawHeightChange={setDrawHeight}
              onStartDrawPolygon={() => {
                setToolMode('draw-polygon');
                setSidebarOpen(false);
              }}
              onFinishDrawPolygon={() => engineRef.current?.finishDrawPolygon()}
              onCancelDrawPolygon={() => {
                engineRef.current?.clearDrawPolygon();
                setToolMode('select');
              }}
              onAddPreset={handleAddPreset}
              onUploadModel={handleUploadModel}
              onUpdateObject={handleUpdateObject}
              onReplaceObjectWithKind={handleReplaceObjectWithKind}
              onDuplicateObject={handleDuplicateObject}
              onDeleteObject={handleDeleteObject}
              onAnalyzeObject={handleAnalyzeSpecificObject}
              onSelectObject={(id) => {
                setSelectedId(id);
                if (id) setActiveTab('studio');
              }}
              onToggleCategoryVisibility={handleToggleCategoryVisibility}
            />
          )}

          {activeTab === 'projects' && (
            <ProjectsPanel
              projects={projects}
              activeProjectId={activeProject.id}
              onSelectProject={handleSelectProject}
              onCreateProject={handleCreateProject}
              onDuplicateProject={handleDuplicateProject}
              onRenameProject={(id, name) =>
                setProjects((prev) =>
                  prev.map((p) => (p.id === id ? { ...p, name } : p))
                )
              }
              onDeleteProject={handleDeleteProject}
              onExportProject={handleExportProject}
              onImportProjectFile={handleImportProjectFile}
            />
          )}
        </div>
      </aside>

      {/* Bottom Floating Sun Timeline Dock */}
      <SunTimelineBar
        lat={activeProject.location.lat}
        dateIso={activeProject.dateIso}
        minutesOfDay={activeProject.minutesOfDay}
        sunPos={sunPos}
        daySummary={daySummary}
        isPlaying={isPlaying}
        onDateChange={(dateIso) => updateActiveProject((p) => ({ ...p, dateIso }))}
        onMinutesChange={(mins) => {
          setIsPlaying(false);
          updateActiveProject((p) => ({ ...p, minutesOfDay: mins }));
        }}
        onTogglePlay={() => setIsPlaying((v) => !v)}
        onJumpNow={handleJumpNow}
      />

      {/* Status Toast */}
      {toast && (
        <div className="toast-pill" role="status" aria-live="polite">
          {toast}
        </div>
      )}

      {/* Printable Property & Garden Solar Report Dialog */}
      <SolarReportDialog
        dialogRef={reportDialogRef}
        project={activeProject}
        daySummary={daySummary}
        analysis={analysis}
        evaluatedMarkers={evaluatedMarkers}
        snapshotUrl={reportSnapshotUrl}
      />

      {/* Native Accessible Modal Dialog for Quick Guide */}
      <dialog ref={helpDialogRef} className="guide-dialog" aria-labelledby="guide-title">
        <div className="guide-dialog-head">
          <h1 id="guide-title">Sombra Solar Quick Guide</h1>
          <form method="dialog">
            <button type="submit" className="drawer-close-btn" aria-label="Close guide">
              <X size={18} />
            </button>
          </form>
        </div>
        <div className="guide-dialog-body">
          <p>
            Explore real-time 3D sunlight, building shadows, and seasonal sun paths for any
            location on Earth.
          </p>
          <ul>
            <li>
              <strong>Navigate 3D:</strong> Drag to orbit, right-drag (or two-finger drag) to pan,
              and scroll/pinch to zoom.
            </li>
            <li>
              <strong>Time &amp; Seasons:</strong> Scrub the bottom timeline, press Play for a full
              day time-lapse, or jump to Summer Solstice, Winter Solstice, Equinox, or Now.
            </li>
            <li>
              <strong>Edit Scene (Model &amp; Layers):</strong> Draw &amp; extrude custom shapes,
              place cuboids, cylinders, roofs, or tropical trees, adjust OpenStreetMap building
              heights, hide structures, or upload custom <code>.glb/.gltf/.obj</code> models.
            </li>
            <li>
              <strong>Garden Solar Exposure Map (Solar tab):</strong> Run the 4 garden analyses
              (Morning, Afternoon, Building Shadows, Seasonal Variation) to divide your yard into
              Full Sun, Partial Sun, Partial Shade, and Shaded planting zones.
            </li>
          </ul>
          <form method="dialog" className="guide-dialog-footer">
            <button type="submit" className="primary-btn" autoFocus>
              Got it
            </button>
          </form>
        </div>
      </dialog>
    </div>
  );
};

export default App;
