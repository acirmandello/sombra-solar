import React from 'react';
import {
  ArrowDownToLine,
  Copy,
  Flame,
  Magnet,
  Maximize2,
  Move,
  Redo2,
  RotateCw,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import type { SceneObject, TransformGizmoMode } from '../types';

interface TransformHudProps {
  selectedObject: SceneObject;
  transformMode: TransformGizmoMode;
  snapEnabled: boolean;
  liveLabel: string | null;
  canUndo: boolean;
  canRedo: boolean;
  onTransformModeChange: (mode: TransformGizmoMode) => void;
  onToggleSnap: () => void;
  onDropToGround: () => void;
  onAnalyzeSelectedObject: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onDeselect: () => void;
}

export const TransformHud: React.FC<TransformHudProps> = ({
  selectedObject,
  transformMode,
  snapEnabled,
  liveLabel,
  canUndo,
  canRedo,
  onTransformModeChange,
  onToggleSnap,
  onDropToGround,
  onAnalyzeSelectedObject,
  onUndo,
  onRedo,
  onDuplicate,
  onDelete,
  onDeselect,
}) => {
  const hint =
    liveLabel ??
    (transformMode === 'translate'
      ? 'Drag 3D arrows or center handle to move'
      : transformMode === 'rotate'
        ? 'Drag the yellow ring around the object to rotate'
        : 'Drag green handle for height, red/blue handles to resize');

  return (
    <div className="transform-hud" role="toolbar" aria-label="3D Object Transform Controls">
      <div className="transform-hud-main">
        <span className="hud-obj-pill" title={selectedObject.name}>
          {selectedObject.name}
        </span>

        <div className="hud-seg-group" role="group" aria-label="Transform gizmo mode">
          <button
            type="button"
            className={`hud-btn ${transformMode === 'translate' ? 'is-active' : ''}`}
            onClick={() => onTransformModeChange('translate')}
            title="Move 3D object directly (Shortcut: G)"
            aria-pressed={transformMode === 'translate'}
          >
            <Move size={14} />
            <span>Move</span>
          </button>
          <button
            type="button"
            className={`hud-btn ${transformMode === 'rotate' ? 'is-active' : ''}`}
            onClick={() => onTransformModeChange('rotate')}
            title="Rotate 3D object directly (Shortcut: R)"
            aria-pressed={transformMode === 'rotate'}
          >
            <RotateCw size={14} />
            <span>Rotate</span>
          </button>
          <button
            type="button"
            className={`hud-btn ${transformMode === 'scale' ? 'is-active' : ''}`}
            onClick={() => onTransformModeChange('scale')}
            title="Resize width, depth & height directly (Shortcut: S)"
            aria-pressed={transformMode === 'scale'}
          >
            <Maximize2 size={14} />
            <span>Resize</span>
          </button>
        </div>

        <div className="hud-divider" aria-hidden="true" />

        <button
          type="button"
          className={`hud-icon-btn ${snapEnabled ? 'is-active-soft' : ''}`}
          onClick={onToggleSnap}
          title={snapEnabled ? 'Grid snap ON (0.5m / 15°)' : 'Grid snap OFF (free movement)'}
          aria-pressed={snapEnabled}
          aria-label="Toggle grid snap"
        >
          <Magnet size={14} />
        </button>

        {selectedObject.y > 0.05 && (
          <button
            type="button"
            className="hud-icon-btn"
            onClick={onDropToGround}
            title="Drop object to ground (Y = 0)"
            aria-label="Drop to ground"
          >
            <ArrowDownToLine size={14} />
          </button>
        )}

        <button
          type="button"
          className="hud-icon-btn"
          disabled={!canUndo}
          onClick={onUndo}
          title="Undo (Ctrl/Cmd+Z)"
          aria-label="Undo"
        >
          <Undo2 size={14} />
        </button>
        <button
          type="button"
          className="hud-icon-btn"
          disabled={!canRedo}
          onClick={onRedo}
          title="Redo (Ctrl/Cmd+Shift+Z)"
          aria-label="Redo"
        >
          <Redo2 size={14} />
        </button>

        <div className="hud-divider" aria-hidden="true" />

        <button
          type="button"
          className="hud-btn is-heatmap-cta"
          onClick={onAnalyzeSelectedObject}
          title="Analyze this 3D object and apply the solar potential heatmap directly onto it"
        >
          <Flame size={14} />
          <span>Analyze 3D</span>
        </button>

        <button
          type="button"
          className="hud-icon-btn"
          onClick={onDuplicate}
          title="Duplicate object (Ctrl/Cmd+D)"
          aria-label="Duplicate selected object"
        >
          <Copy size={14} />
        </button>
        <button
          type="button"
          className="hud-icon-btn danger"
          onClick={onDelete}
          title="Delete object (Delete)"
          aria-label="Delete selected object"
        >
          <Trash2 size={14} />
        </button>
        <button
          type="button"
          className="hud-icon-btn"
          onClick={onDeselect}
          title="Done editing (Esc)"
          aria-label="Deselect object"
        >
          <X size={14} />
        </button>
      </div>

      <div className={`transform-hud-hint ${liveLabel ? 'is-live' : ''}`} aria-live="polite">
        {hint}
      </div>
    </div>
  );
};
