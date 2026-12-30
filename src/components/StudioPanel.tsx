import React, { useRef, useState } from 'react';
import {
  ArrowDownToLine,
  Box,
  Building2,
  Check,
  Copy,
  Cylinder,
  Eye,
  EyeOff,
  Flame,
  Home,
  Layers,
  Maximize2,
  Move,
  Pentagon,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Trash2,
  Trees,
  Upload,
  X,
} from 'lucide-react';
import type {
  RoofStyle,
  SceneObject,
  ToolMode,
  TransformGizmoMode,
  TreeStyle,
  Vec2,
} from '../types';

interface StudioPanelProps {
  objects: SceneObject[];
  selectedObject: SceneObject | null;
  toolMode: ToolMode;
  transformMode: TransformGizmoMode;
  onTransformModeChange: (mode: TransformGizmoMode) => void;
  drawPoints: Vec2[];
  drawHeight: number;
  onDrawHeightChange: (h: number) => void;
  onStartDrawPolygon: () => void;
  onFinishDrawPolygon: () => void;
  onCancelDrawPolygon: () => void;
  onAddPreset: (
    kind: 'cuboid' | 'cylinder' | 'roof' | 'tree',
    subStyle?: RoofStyle | TreeStyle
  ) => void;
  onUploadModel: (file: File, replaceSelectedId?: string) => Promise<void>;
  onUpdateObject: (id: string, patch: Partial<SceneObject>) => void;
  onReplaceObjectWithKind: (
    id: string,
    kind: 'cuboid' | 'cylinder' | 'roof' | 'tree',
    subStyle?: RoofStyle | TreeStyle
  ) => void;
  onDuplicateObject: (id: string) => void;
  onDeleteObject: (id: string) => void;
  onAnalyzeObject: (id: string) => void;
  onSelectObject: (id: string | null) => void;
  onToggleCategoryVisibility: (
    category: 'property' | 'neighbor' | 'vegetation',
    visible: boolean
  ) => void;
  mode: 'studio' | 'objects';
}

const COLOR_SWATCHES = [
  '#ecebe6',
  '#d8d8d6',
  '#d9c5a3',
  '#b56345',
  '#5b6670',
  '#ffe434',
  '#3f7d3a',
  '#2f5f3b',
];

export const StudioPanel: React.FC<StudioPanelProps> = ({
  objects,
  selectedObject,
  toolMode,
  transformMode,
  onTransformModeChange,
  drawPoints,
  drawHeight,
  onDrawHeightChange,
  onStartDrawPolygon,
  onFinishDrawPolygon,
  onCancelDrawPolygon,
  onAddPreset,
  onUploadModel,
  onUpdateObject,
  onReplaceObjectWithKind,
  onDuplicateObject,
  onDeleteObject,
  onAnalyzeObject,
  onSelectObject,
  onToggleCategoryVisibility,
  mode,
}) => {
  const addModelInputRef = useRef<HTMLInputElement>(null);
  const replaceModelInputRef = useRef<HTMLInputElement>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const handleFileUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
    replaceId?: string
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadError(null);
    setUploading(true);
    try {
      await onUploadModel(file, replaceId);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed to load 3D model.');
    } finally {
      setUploading(false);
    }
  };

  if (mode === 'objects') {
    const buildings = objects.filter((o) => o.category === 'property' || o.category === 'custom');
    const neighbors = objects.filter((o) => o.category === 'neighbor');
    const vegetation = objects.filter((o) => o.category === 'vegetation');

    const anyBuildingsVis = buildings.some((o) => o.visible);
    const anyNeighborsVis = neighbors.some((o) => o.visible);
    const anyVegVis = vegetation.some((o) => o.visible);

    const renderGroup = (
      title: string,
      list: SceneObject[],
      cat: 'property' | 'neighbor' | 'vegetation',
      anyVisible: boolean
    ) => (
      <div className="panel-section">
        <div className="section-head-row">
          <h3 className="section-title">
            {title} <span className="count-pill">{list.length}</span>
          </h3>
          {list.length > 0 && (
            <button
              type="button"
              className="mini-text-btn"
              onClick={() => onToggleCategoryVisibility(cat, !anyVisible)}
            >
              {anyVisible ? 'Hide all' : 'Show all'}
            </button>
          )}
        </div>
        {list.length === 0 ? (
          <p className="muted-note">No items in this layer yet.</p>
        ) : (
          <ul className="object-list">
            {list.map((obj) => (
              <li
                key={obj.id}
                className={`object-row ${selectedObject?.id === obj.id ? 'is-selected' : ''} ${
                  !obj.visible ? 'is-hidden' : ''
                }`}
              >
                <button
                  type="button"
                  className="object-select-btn"
                  onClick={() => onSelectObject(obj.id)}
                >
                  <span
                    className="color-dot"
                    style={{ backgroundColor: obj.color }}
                    aria-hidden="true"
                  />
                  <span className="obj-name">{obj.name}</span>
                  <span className="obj-meta">{obj.height.toFixed(1)}m</span>
                </button>
                <button
                  type="button"
                  className="row-icon-btn"
                  aria-label={obj.visible ? `Hide ${obj.name}` : `Show ${obj.name}`}
                  title={obj.visible ? 'Hide object' : 'Show object'}
                  onClick={() => onUpdateObject(obj.id, { visible: !obj.visible })}
                >
                  {obj.visible ? <Eye size={14} /> : <EyeOff size={14} />}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    );

    return (
      <div className="panel-scroll">
        <div className="panel-intro">
          <Layers size={15} />
          <span>Hide existing buildings or trees, or click any structure to adjust its height.</span>
        </div>
        {renderGroup('Property & Custom Structures', buildings, 'property', anyBuildingsVis)}
        {renderGroup('Neighboring & OSM Buildings', neighbors, 'neighbor', anyNeighborsVis)}
        {renderGroup('Trees & Vegetation', vegetation, 'vegetation', anyVegVis)}
      </div>
    );
  }

  // STUDIO MODE (Add 3D Shapes, Upload Models, Edit Selected)
  return (
    <div className="panel-scroll">
      {/* Draw & Extrude Polygon Banner */}
      <div className="panel-section">
        <div className="section-head-row">
          <h3 className="section-title">Draw &amp; Extrude 3D Shape</h3>
        </div>

        {toolMode === 'draw-polygon' ? (
          <div className="draw-active-box">
            <p className="draw-hint">
              Click on the 3D ground to place corners ({drawPoints.length} placed). Double-click
              or click Finish once you have 3+ corners.
            </p>
            <div className="field-inline">
              <label htmlFor="extrude-h">Extrude height (m)</label>
              <input
                id="extrude-h"
                type="number"
                min={0.5}
                max={80}
                step={0.5}
                value={drawHeight}
                onChange={(e) => onDrawHeightChange(Math.max(0.5, Number(e.target.value) || 3))}
                className="num-input"
              />
            </div>
            <div className="btn-row">
              <button
                type="button"
                className="primary-btn"
                disabled={drawPoints.length < 3}
                onClick={onFinishDrawPolygon}
              >
                <Check size={14} />
                <span>Extrude Shape</span>
              </button>
              <button type="button" className="ghost-btn" onClick={onCancelDrawPolygon}>
                <X size={14} />
                <span>Cancel</span>
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className="draw-launch-btn" onClick={onStartDrawPolygon}>
            <Pentagon size={15} />
            <span>Draw Custom Footprint on Map</span>
          </button>
        )}
      </div>

      {/* Predefined 3D Objects */}
      <div className="panel-section">
        <h3 className="section-title">Add Predefined Objects</h3>
        <div className="preset-grid">
          <button
            type="button"
            className="preset-card"
            onClick={() => onAddPreset('cuboid')}
          >
            <Box size={17} />
            <span>Cuboid</span>
          </button>
          <button
            type="button"
            className="preset-card"
            onClick={() => onAddPreset('cylinder')}
          >
            <Cylinder size={17} />
            <span>Cylinder</span>
          </button>
          <button
            type="button"
            className="preset-card"
            onClick={() => onAddPreset('roof', 'gable')}
          >
            <Home size={17} />
            <span>Gable Roof</span>
          </button>
          <button
            type="button"
            className="preset-card"
            onClick={() => onAddPreset('roof', 'hip')}
          >
            <Home size={17} />
            <span>Hip Roof</span>
          </button>
          <button
            type="button"
            className="preset-card"
            onClick={() => onAddPreset('roof', 'shed')}
          >
            <Home size={17} />
            <span>Shed Roof</span>
          </button>
          <button
            type="button"
            className="preset-card"
            onClick={() => onAddPreset('roof', 'pyramid')}
          >
            <Home size={17} />
            <span>Pyramid Roof</span>
          </button>
          <button
            type="button"
            className="preset-card"
            onClick={() => onAddPreset('tree', 'broadleaf')}
          >
            <Trees size={17} />
            <span>Shade Tree</span>
          </button>
          <button
            type="button"
            className="preset-card"
            onClick={() => onAddPreset('tree', 'palm')}
          >
            <Trees size={17} />
            <span>Tropical Palm</span>
          </button>
          <button
            type="button"
            className="preset-card"
            onClick={() => onAddPreset('tree', 'conifer')}
          >
            <Trees size={17} />
            <span>Pine / Conifer</span>
          </button>
          <button
            type="button"
            className="preset-card"
            onClick={() => onAddPreset('tree', 'hedge')}
          >
            <Trees size={17} />
            <span>Garden Hedge</span>
          </button>
        </div>
      </div>

      {/* Upload Custom 3D Model (.glb / .gltf / .obj) */}
      <div className="panel-section">
        <h3 className="section-title">Custom 3D Model (Studio)</h3>
        <input
          ref={addModelInputRef}
          type="file"
          accept=".glb,.gltf,.obj"
          className="sr-only"
          onChange={(e) => handleFileUpload(e)}
        />
        <input
          ref={replaceModelInputRef}
          type="file"
          accept=".glb,.gltf,.obj"
          className="sr-only"
          onChange={(e) => handleFileUpload(e, selectedObject?.id)}
        />
        <button
          type="button"
          className="secondary-btn full-width"
          disabled={uploading}
          onClick={() => addModelInputRef.current?.click()}
        >
          <Upload size={15} />
          <span>{uploading ? 'Loading 3D model…' : 'Upload .GLB / .GLTF / .OBJ Model'}</span>
        </button>
        {uploadError && <p className="error-note">{uploadError}</p>}
      </div>

      {/* Selected Object Inspector */}
      <div className="panel-section">
        <div className="section-head-row">
          <h3 className="section-title">Selected Object</h3>
          {selectedObject && (
            <div className="inline-actions">
              <button
                type="button"
                className="row-icon-btn"
                title={selectedObject.visible ? 'Hide object' : 'Show object'}
                aria-label={selectedObject.visible ? 'Hide object' : 'Show object'}
                onClick={() =>
                  onUpdateObject(selectedObject.id, { visible: !selectedObject.visible })
                }
              >
                {selectedObject.visible ? <Eye size={14} /> : <EyeOff size={14} />}
              </button>
              <button
                type="button"
                className="row-icon-btn"
                title="Duplicate object"
                aria-label="Duplicate object"
                onClick={() => onDuplicateObject(selectedObject.id)}
              >
                <Copy size={14} />
              </button>
              <button
                type="button"
                className="row-icon-btn danger"
                title="Delete object"
                aria-label="Delete object"
                onClick={() => onDeleteObject(selectedObject.id)}
              >
                <Trash2 size={14} />
              </button>
            </div>
          )}
        </div>

        {!selectedObject ? (
          <p className="muted-note">
            Click any building, roof, or tree in the 3D scene to edit its height, dimensions,
            hide it, or replace it with a custom model.
          </p>
        ) : (
          <div className="inspector-card">
            <div className="inspector-field">
              <label htmlFor="obj-name-input">Name</label>
              <input
                id="obj-name-input"
                type="text"
                className="text-input"
                value={selectedObject.name}
                onChange={(e) => onUpdateObject(selectedObject.id, { name: e.target.value })}
              />
            </div>

            {selectedObject.kind === 'osm-building' && (
              <div className="osm-badge-row">
                <Building2 size={13} />
                <span>
                  OSM Building · {Math.max(1, Math.round(selectedObject.height / 3.2))} floors
                  approx.
                </span>
              </div>
            )}

            {/* Analyze This 3D Object Directly with Heatmap */}
            <button
              type="button"
              className="primary-btn full-width"
              onClick={() => onAnalyzeObject(selectedObject.id)}
            >
              <Flame size={15} />
              <span>Analyze &amp; Put Heat Map on This 3D Object</span>
            </button>

            {/* Visual 3D Gizmo Controls (Direct on-canvas manipulation) */}
            <div className="gizmo-panel-box">
              <div className="gizmo-panel-label">3D Viewport Handles</div>
              <div className="gizmo-mode-row">
                <button
                  type="button"
                  className={`gizmo-mode-btn ${transformMode === 'translate' ? 'is-active' : ''}`}
                  onClick={() => onTransformModeChange('translate')}
                >
                  <Move size={14} />
                  <span>Move</span>
                </button>
                <button
                  type="button"
                  className={`gizmo-mode-btn ${transformMode === 'rotate' ? 'is-active' : ''}`}
                  onClick={() => onTransformModeChange('rotate')}
                >
                  <RotateCw size={14} />
                  <span>Rotate</span>
                </button>
                <button
                  type="button"
                  className={`gizmo-mode-btn ${transformMode === 'scale' ? 'is-active' : ''}`}
                  onClick={() => onTransformModeChange('scale')}
                >
                  <Maximize2 size={14} />
                  <span>Resize</span>
                </button>
              </div>
              <div className="quick-adjust-row">
                <button
                  type="button"
                  className="mini-pill-btn"
                  onClick={() =>
                    onUpdateObject(selectedObject.id, {
                      rotationDeg: (selectedObject.rotationDeg - 15 + 360) % 360,
                    })
                  }
                  title="Rotate 15° counter-clockwise"
                >
                  <RotateCcw size={12} /> -15°
                </button>
                <button
                  type="button"
                  className="mini-pill-btn"
                  onClick={() =>
                    onUpdateObject(selectedObject.id, {
                      rotationDeg: (selectedObject.rotationDeg + 15) % 360,
                    })
                  }
                  title="Rotate 15° clockwise"
                >
                  <RotateCw size={12} /> +15°
                </button>
                <button
                  type="button"
                  className="mini-pill-btn"
                  onClick={() =>
                    onUpdateObject(selectedObject.id, {
                      height: Number(Math.max(0.5, selectedObject.height - 1).toFixed(1)),
                    })
                  }
                >
                  -1m H
                </button>
                <button
                  type="button"
                  className="mini-pill-btn"
                  onClick={() =>
                    onUpdateObject(selectedObject.id, {
                      height: Number(Math.min(60, selectedObject.height + 1).toFixed(1)),
                    })
                  }
                >
                  +1m H
                </button>
                {selectedObject.y > 0.05 && (
                  <button
                    type="button"
                    className="mini-pill-btn"
                    onClick={() => onUpdateObject(selectedObject.id, { y: 0 })}
                  >
                    <ArrowDownToLine size={12} /> Ground
                  </button>
                )}
              </div>
            </div>

            {/* Height Slider — primary control for OSM & custom buildings */}
            <div className="inspector-field">
              <div className="field-label-row">
                <label htmlFor="obj-height-range">Height</label>
                <span className="val-pill">{selectedObject.height.toFixed(1)} m</span>
              </div>
              <input
                id="obj-height-range"
                type="range"
                min={0.5}
                max={45}
                step={0.2}
                value={selectedObject.height}
                onChange={(e) =>
                  onUpdateObject(selectedObject.id, { height: Number(e.target.value) })
                }
              />
            </div>

            {/* Optional Exact Coordinates & Dimensions */}
            <details className="exact-coords-details">
              <summary>Exact Coordinates &amp; Dimensions (Optional)</summary>
              <div className="num-grid">
                {selectedObject.kind !== 'polygon' && selectedObject.kind !== 'osm-building' && (
                  <>
                    <label className="num-cell">
                      <span>Width (m)</span>
                      <input
                        type="number"
                        min={0.4}
                        max={80}
                        step={0.5}
                        value={selectedObject.width}
                        onChange={(e) =>
                          onUpdateObject(selectedObject.id, {
                            width: Math.max(0.4, Number(e.target.value) || 1),
                          })
                        }
                      />
                    </label>
                    <label className="num-cell">
                      <span>Depth (m)</span>
                      <input
                        type="number"
                        min={0.4}
                        max={80}
                        step={0.5}
                        value={selectedObject.depth}
                        onChange={(e) =>
                          onUpdateObject(selectedObject.id, {
                            depth: Math.max(0.4, Number(e.target.value) || 1),
                          })
                        }
                      />
                    </label>
                  </>
                )}
                <label className="num-cell">
                  <span>Pos X (E/W)</span>
                  <input
                    type="number"
                    step={0.5}
                    value={selectedObject.x}
                    onChange={(e) =>
                      onUpdateObject(selectedObject.id, { x: Number(e.target.value) || 0 })
                    }
                  />
                </label>
                <label className="num-cell">
                  <span>Pos Z (S/N)</span>
                  <input
                    type="number"
                    step={0.5}
                    value={selectedObject.z}
                    onChange={(e) =>
                      onUpdateObject(selectedObject.id, { z: Number(e.target.value) || 0 })
                    }
                  />
                </label>
                <label className="num-cell">
                  <span>Elevation Y</span>
                  <input
                    type="number"
                    min={0}
                    max={60}
                    step={0.2}
                    value={selectedObject.y}
                    onChange={(e) =>
                      onUpdateObject(selectedObject.id, {
                        y: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                  />
                </label>
                <label className="num-cell">
                  <span>Rotate (°)</span>
                  <input
                    type="number"
                    step={5}
                    value={selectedObject.rotationDeg}
                    onChange={(e) =>
                      onUpdateObject(selectedObject.id, {
                        rotationDeg: Number(e.target.value) || 0,
                      })
                    }
                  />
                </label>
              </div>
            </details>

            {/* Sub-style selector for Roofs or Trees */}
            {selectedObject.kind === 'roof' && (
              <div className="inspector-field">
                <label htmlFor="roof-style-select">Roof Shape</label>
                <select
                  id="roof-style-select"
                  className="select-input"
                  value={selectedObject.roofStyle ?? 'gable'}
                  onChange={(e) =>
                    onUpdateObject(selectedObject.id, {
                      roofStyle: e.target.value as RoofStyle,
                    })
                  }
                >
                  <option value="gable">Gable Roof</option>
                  <option value="hip">Hip Roof</option>
                  <option value="shed">Shed / Mono-pitch Roof</option>
                  <option value="pyramid">Pyramid Roof</option>
                </select>
              </div>
            )}

            {selectedObject.kind === 'tree' && (
              <div className="inspector-field">
                <label htmlFor="tree-style-select">Tree Type</label>
                <select
                  id="tree-style-select"
                  className="select-input"
                  value={selectedObject.treeStyle ?? 'broadleaf'}
                  onChange={(e) =>
                    onUpdateObject(selectedObject.id, {
                      treeStyle: e.target.value as TreeStyle,
                    })
                  }
                >
                  <option value="broadleaf">Broadleaf Shade Tree</option>
                  <option value="palm">Tropical Palm</option>
                  <option value="conifer">Conifer / Pine</option>
                  <option value="hedge">Garden Hedge</option>
                </select>
              </div>
            )}

            {/* Color Swatches */}
            {selectedObject.kind !== 'custom-model' && (
              <div className="inspector-field">
                <span>Surface Color</span>
                <div className="swatch-row">
                  {COLOR_SWATCHES.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      className={`swatch-btn ${selectedObject.color === hex ? 'is-active' : ''}`}
                      style={{ backgroundColor: hex }}
                      aria-label={`Set color ${hex}`}
                      onClick={() => onUpdateObject(selectedObject.id, { color: hex })}
                    />
                  ))}
                </div>
              </div>
            )}

            {/* Replace Existing Object */}
            <div className="replace-box">
              <div className="replace-title">
                <RefreshCw size={13} />
                <span>Replace Existing Object</span>
              </div>
              <div className="replace-btns">
                <button
                  type="button"
                  className="mini-pill-btn"
                  onClick={() => replaceModelInputRef.current?.click()}
                >
                  Upload 3D Model
                </button>
                <button
                  type="button"
                  className="mini-pill-btn"
                  onClick={() => onReplaceObjectWithKind(selectedObject.id, 'cuboid')}
                >
                  Cuboid
                </button>
                <button
                  type="button"
                  className="mini-pill-btn"
                  onClick={() => onReplaceObjectWithKind(selectedObject.id, 'tree', 'palm')}
                >
                  Palm
                </button>
                <button
                  type="button"
                  className="mini-pill-btn"
                  onClick={() => onReplaceObjectWithKind(selectedObject.id, 'cylinder')}
                >
                  Cylinder
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
