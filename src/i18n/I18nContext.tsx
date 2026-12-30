import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

export type LanguageCode = 'en' | 'pt-BR' | 'es';

export const LANGUAGE_OPTIONS: Array<{
  code: LanguageCode;
  shortLabel: string;
  label: string;
  nativeLabel: string;
}> = [
  { code: 'en', shortLabel: 'EN', label: 'English', nativeLabel: 'English' },
  { code: 'pt-BR', shortLabel: 'PT', label: 'Portuguese (Brazil)', nativeLabel: 'Português (BR)' },
  { code: 'es', shortLabel: 'ES', label: 'Spanish', nativeLabel: 'Español' },
];

const STORAGE_KEY = 'sombra_solar_lang_v1';

const en = {
  // TopBar
  searchPlaceholder: 'Search address, city or lat, lng…',
  searchAria: 'Search location, address, or coordinates',
  clearSearch: 'Clear search',
  matchingLocations: 'Matching locations',
  searching: 'Searching…',
  loadOsmBtn: 'Load OSM 3D Buildings here',
  loadingOsm: 'Loading OSM 3D Buildings…',
  toolSelect: 'Select',
  toolMove: 'Move',
  toolDraw: 'Draw',
  toolProbe: 'Probe',
  toolSelectTitle: 'Select and inspect 3D objects (V)',
  toolMoveTitle: 'Drag to move, rotate, or resize 3D objects (M)',
  toolDrawTitle: 'Draw polygon on ground to extrude into a 3D structure (D)',
  toolProbeTitle: 'Click any point on the ground to probe sun hours (P)',
  view2d: '2D',
  view3d: '3D',
  toggle2d3dTitle: 'Switch to 2D top-down plan',
  toggle3dTitle: 'Switch to 3D perspective',
  groundLayerMenu: 'Ground map layer',
  groundLayerBtnTitle: 'Choose ground map layer (Architectural, OSM, or Satellite)',
  layerArchitectural: 'Architectural Base',
  layerArchitecturalShort: 'Base',
  layerArchitecturalSource: 'Local grid',
  layerStreets: 'Street Map',
  layerStreetsShort: 'OSM',
  layerStreetsSource: 'OpenStreetMap',
  layerSatellite: 'Satellite Imagery',
  layerSatelliteShort: 'Sat',
  layerSatelliteSource: 'ArcGIS',
  heatmap: 'Heatmap',
  heatmapTitle: 'Toggle 3D Solar Irradiance Heatmap on facades, roofs & terrain',
  sunPath: 'Sun Path',
  sunPathTitle: 'Toggle 3D Sun Trajectory Arc',
  studio: 'Studio',
  studioTitle: 'Open/close Studio & Solar Analysis drawer',
  snapshotTitle: 'Download PNG snapshot of current 3D view',
  resetCameraTitle: 'Reset 3D camera view',
  languageMenu: 'Language',
  languageBtnTitle: 'Change interface language',

  // Drawer Tabs
  tabSolar: 'Solar',
  tabStudio: 'Studio',
  tabLayers: 'Layers',
  tabProjects: 'Projects',

  // SunTimelineBar
  daylight: 'Daylight',
  night: 'Night',
  now: 'Now',
  nowTitle: 'Jump to current date and time',
  summer: 'Summer',
  winter: 'Winter',
  equinox: 'Equinox',
  alt: 'Alt',
  az: 'Az',
  morning: 'Morning',
  noon: 'Noon',
  afternoon: 'Afternoon',
  pauseAnimation: 'Pause day simulation',
  playAnimation: 'Animate sun through the day',

  // AnalyzeModeCard
  visualize: 'VISUALIZE',
  analyze: 'ANALYZE',
  allSurfaces: 'All 3D Surfaces',
  onlyPrefix: 'Only',
  analyzeCaption: 'Click on any surface on the heat map to analyze its solar potential',
  sunPerDay: 'Sun / day',
  shaded: 'Shaded',
  surfaceFallback: '3D Surface',

  // ProjectsPanel
  projectsIntro: 'Manage multiple property, architecture, or garden projects locally in your browser.',
  newProject: 'New Project',
  newProjectPlaceholder: 'e.g. Backyard Tropical Garden',
  create: 'Create',
  savedProjects: 'Saved Projects',
  active: 'Active',
  objectsCount: 'objects',
  activeProjectSettings: 'Active Project Settings',
  projectName: 'Project Name',
  exportJson: 'Export JSON',
  importJson: 'Import JSON',
  invalidProjectJson: 'Invalid project JSON file.',
  duplicateProject: 'Duplicate project',
  exportProject: 'Export project JSON',
  deleteProject: 'Delete project',

  // Generic
  close: 'Close',
};

export type TranslationKeys = keyof typeof en;
type Dictionary = Record<TranslationKeys, string>;

const ptBR: Dictionary = {
  searchPlaceholder: 'Buscar endereço, cidade ou lat, lng…',
  searchAria: 'Buscar local, endereço ou coordenadas',
  clearSearch: 'Limpar busca',
  matchingLocations: 'Locais encontrados',
  searching: 'Buscando…',
  loadOsmBtn: 'Carregar prédios 3D do OSM aqui',
  loadingOsm: 'Carregando prédios 3D do OSM…',
  toolSelect: 'Selecionar',
  toolMove: 'Mover',
  toolDraw: 'Desenhar',
  toolProbe: 'Medir',
  toolSelectTitle: 'Selecionar e inspecionar objetos 3D (V)',
  toolMoveTitle: 'Arrastar para mover, rotacionar ou redimensionar objetos 3D (M)',
  toolDrawTitle: 'Desenhar polígono no solo para extrudar em 3D (D)',
  toolProbeTitle: 'Clicar em qualquer ponto para medir horas de sol (P)',
  view2d: '2D',
  view3d: '3D',
  toggle2d3dTitle: 'Alternar para planta superior 2D',
  toggle3dTitle: 'Alternar para perspectiva 3D',
  groundLayerMenu: 'Camada de mapa',
  groundLayerBtnTitle: 'Escolher camada de mapa (Arquitetônica, OSM ou Satélite)',
  layerArchitectural: 'Base Arquitetônica',
  layerArchitecturalShort: 'Base',
  layerArchitecturalSource: 'Grade local',
  layerStreets: 'Mapa de Ruas',
  layerStreetsShort: 'OSM',
  layerStreetsSource: 'OpenStreetMap',
  layerSatellite: 'Imagem de Satélite',
  layerSatelliteShort: 'Sat',
  layerSatelliteSource: 'ArcGIS',
  heatmap: 'Mapa de Calor',
  heatmapTitle: 'Alternar mapa de calor de irradiância solar 3D',
  sunPath: 'Trajetória',
  sunPathTitle: 'Alternar arco da trajetória solar 3D',
  studio: 'Estúdio',
  studioTitle: 'Abrir/fechar painel Estúdio e Análise Solar',
  snapshotTitle: 'Baixar captura PNG da cena 3D atual',
  resetCameraTitle: 'Redefinir câmera 3D',
  languageMenu: 'Idioma',
  languageBtnTitle: 'Alterar idioma da interface',

  tabSolar: 'Solar',
  tabStudio: 'Estúdio',
  tabLayers: 'Camadas',
  tabProjects: 'Projetos',

  daylight: 'Dia',
  night: 'Noite',
  now: 'Agora',
  nowTitle: 'Ir para a data e hora atuais',
  summer: 'Verão',
  winter: 'Inverno',
  equinox: 'Equinócio',
  alt: 'Alt',
  az: 'Az',
  morning: 'Manhã',
  noon: 'Meio-dia',
  afternoon: 'Tarde',
  pauseAnimation: 'Pausar simulação do dia',
  playAnimation: 'Animar o sol ao longo do dia',

  visualize: 'VISUALIZAR',
  analyze: 'ANALISAR',
  allSurfaces: 'Todas as superfícies',
  onlyPrefix: 'Apenas',
  analyzeCaption: 'Clique em qualquer superfície no mapa de calor para analisar o potencial solar',
  sunPerDay: 'Sol / dia',
  shaded: 'Sombra',
  surfaceFallback: 'Superfície 3D',

  projectsIntro: 'Gerencie vários projetos de imóvel, arquitetura ou jardim localmente no navegador.',
  newProject: 'Novo Projeto',
  newProjectPlaceholder: 'ex.: Jardim Tropical dos Fundos',
  create: 'Criar',
  savedProjects: 'Projetos Salvos',
  active: 'Ativo',
  objectsCount: 'objetos',
  activeProjectSettings: 'Configurações do Projeto Ativo',
  projectName: 'Nome do Projeto',
  exportJson: 'Exportar JSON',
  importJson: 'Importar JSON',
  invalidProjectJson: 'Arquivo JSON de projeto inválido.',
  duplicateProject: 'Duplicar projeto',
  exportProject: 'Exportar projeto em JSON',
  deleteProject: 'Excluir projeto',

  close: 'Fechar',
};

const es: Dictionary = {
  searchPlaceholder: 'Buscar dirección, ciudad o lat, lng…',
  searchAria: 'Buscar ubicación, dirección o coordenadas',
  clearSearch: 'Limpiar búsqueda',
  matchingLocations: 'Ubicaciones encontradas',
  searching: 'Buscando…',
  loadOsmBtn: 'Cargar edificios 3D de OSM aquí',
  loadingOsm: 'Cargando edificios 3D de OSM…',
  toolSelect: 'Seleccionar',
  toolMove: 'Mover',
  toolDraw: 'Dibujar',
  toolProbe: 'Medir',
  toolSelectTitle: 'Seleccionar e inspeccionar objetos 3D (V)',
  toolMoveTitle: 'Arrastrar para mover, rotar o escalar objetos 3D (M)',
  toolDrawTitle: 'Dibujar polígono en el suelo para extruir en 3D (D)',
  toolProbeTitle: 'Hacer clic en cualquier punto para medir horas de sol (P)',
  view2d: '2D',
  view3d: '3D',
  toggle2d3dTitle: 'Cambiar a vista superior 2D',
  toggle3dTitle: 'Cambiar a perspectiva 3D',
  groundLayerMenu: 'Capa del mapa',
  groundLayerBtnTitle: 'Elegir capa del mapa (Arquitectónica, OSM o Satélite)',
  layerArchitectural: 'Base Arquitectónica',
  layerArchitecturalShort: 'Base',
  layerArchitecturalSource: 'Cuadrícula local',
  layerStreets: 'Mapa de Calles',
  layerStreetsShort: 'OSM',
  layerStreetsSource: 'OpenStreetMap',
  layerSatellite: 'Imagen Satelital',
  layerSatelliteShort: 'Sat',
  layerSatelliteSource: 'ArcGIS',
  heatmap: 'Mapa de Calor',
  heatmapTitle: 'Alternar mapa de calor de irradiancia solar 3D',
  sunPath: 'Trayectoria',
  sunPathTitle: 'Alternar arco de trayectoria solar 3D',
  studio: 'Estudio',
  studioTitle: 'Abrir/cerrar panel Estudio y Análisis Solar',
  snapshotTitle: 'Descargar captura PNG de la vista 3D actual',
  resetCameraTitle: 'Restablecer cámara 3D',
  languageMenu: 'Idioma',
  languageBtnTitle: 'Cambiar idioma de la interfaz',

  tabSolar: 'Solar',
  tabStudio: 'Estudio',
  tabLayers: 'Capas',
  tabProjects: 'Proyectos',

  daylight: 'Día',
  night: 'Noche',
  now: 'Ahora',
  nowTitle: 'Ir a la fecha y hora actuales',
  summer: 'Verano',
  winter: 'Invierno',
  equinox: 'Equinoccio',
  alt: 'Alt',
  az: 'Az',
  morning: 'Mañana',
  noon: 'Mediodía',
  afternoon: 'Tarde',
  pauseAnimation: 'Pausar simulación del día',
  playAnimation: 'Animar el sol durante el día',

  visualize: 'VISUALIZAR',
  analyze: 'ANALIZAR',
  allSurfaces: 'Todas las superficies',
  onlyPrefix: 'Solo',
  analyzeCaption: 'Haz clic en cualquier superficie del mapa de calor para analizar su potencial solar',
  sunPerDay: 'Sol / día',
  shaded: 'Sombra',
  surfaceFallback: 'Superficie 3D',

  projectsIntro: 'Administra varios proyectos de propiedad, arquitectura o jardín localmente en tu navegador.',
  newProject: 'Nuevo Proyecto',
  newProjectPlaceholder: 'ej.: Jardín Tropical Trasero',
  create: 'Crear',
  savedProjects: 'Proyectos Guardados',
  active: 'Activo',
  objectsCount: 'objetos',
  activeProjectSettings: 'Configuración del Proyecto Activo',
  projectName: 'Nombre del Proyecto',
  exportJson: 'Exportar JSON',
  importJson: 'Importar JSON',
  invalidProjectJson: 'Archivo JSON de proyecto no válido.',
  duplicateProject: 'Duplicar proyecto',
  exportProject: 'Exportar proyecto como JSON',
  deleteProject: 'Eliminar proyecto',

  close: 'Cerrar',
};

const DICTIONARIES: Record<LanguageCode, Dictionary> = {
  en,
  'pt-BR': ptBR,
  es,
};

function detectInitialLanguage(): LanguageCode {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'en' || saved === 'pt-BR' || saved === 'es') {
      return saved;
    }
  } catch {
    // Ignore storage errors
  }

  if (typeof navigator !== 'undefined') {
    const navLang = (navigator.language || '').toLowerCase();
    if (navLang.startsWith('pt')) return 'pt-BR';
    if (navLang.startsWith('es')) return 'es';
  }
  return 'en';
}

interface I18nContextValue {
  lang: LanguageCode;
  setLang: (lang: LanguageCode) => void;
  t: (key: TranslationKeys) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<LanguageCode>(() => detectInitialLanguage());

  const setLang = useCallback((next: LanguageCode) => {
    setLangState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const value = useMemo<I18nContextValue>(
    () => ({
      lang,
      setLang,
      t: (key) => DICTIONARIES[lang][key] ?? en[key],
    }),
    [lang, setLang]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used inside <I18nProvider>');
  }
  return ctx;
}
