import React, { useRef, useState } from 'react';
import {
  Copy,
  Download,
  FolderKanban,
  FolderPlus,
  Trash2,
  Upload,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import type { SolarProject } from '../types';

interface ProjectsPanelProps {
  projects: SolarProject[];
  activeProjectId: string;
  onSelectProject: (id: string) => void;
  onCreateProject: (name: string) => void;
  onDuplicateProject: (id: string) => void;
  onRenameProject: (id: string, name: string) => void;
  onDeleteProject: (id: string) => void;
  onExportProject: (project: SolarProject) => void;
  onImportProjectFile: (file: File) => Promise<void>;
}

export const ProjectsPanel: React.FC<ProjectsPanelProps> = ({
  projects,
  activeProjectId,
  onSelectProject,
  onCreateProject,
  onDuplicateProject,
  onRenameProject,
  onDeleteProject,
  onExportProject,
  onImportProjectFile,
}) => {
  const { t } = useI18n();
  const [newName, setNewName] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? projects[0];

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim() || `Solar Study ${projects.length + 1}`;
    onCreateProject(trimmed);
    setNewName('');
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportError(null);
    try {
      await onImportProjectFile(file);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : t('invalidProjectJson'));
    }
  };

  return (
    <div className="panel-scroll">
      <div className="panel-intro">
        <FolderKanban size={15} />
        <span>{t('projectsIntro')}</span>
      </div>

      {/* Create New Project */}
      <div className="panel-section">
        <h3 className="section-title">{t('newProject')}</h3>
        <form className="new-proj-form" onSubmit={handleCreate}>
          <input
            type="text"
            className="text-input"
            aria-label={t('newProject')}
            placeholder={t('newProjectPlaceholder')}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <button type="submit" className="primary-btn">
            <FolderPlus size={15} />
            <span>{t('create')}</span>
          </button>
        </form>
      </div>

      {/* Project List */}
      <div className="panel-section">
        <h3 className="section-title">
          {t('savedProjects')} <span className="count-pill">{projects.length}</span>
        </h3>
        <ul className="project-list">
          {projects.map((proj) => {
            const isActive = proj.id === activeProjectId;
            return (
              <li key={proj.id} className={`project-card ${isActive ? 'is-active' : ''}`}>
                <button
                  type="button"
                  className="project-select-btn"
                  onClick={() => onSelectProject(proj.id)}
                >
                  <div className="proj-title-row">
                    <strong>{proj.name}</strong>
                    {isActive && <span className="active-tag">{t('active')}</span>}
                  </div>
                  <span className="proj-meta">
                    {proj.location.name} · {proj.objects.length} {t('objectsCount')}
                  </span>
                </button>
                <div className="proj-actions">
                  <button
                    type="button"
                    className="row-icon-btn"
                    title={t('duplicateProject')}
                    aria-label={`${t('duplicateProject')}: ${proj.name}`}
                    onClick={() => onDuplicateProject(proj.id)}
                  >
                    <Copy size={14} />
                  </button>
                  <button
                    type="button"
                    className="row-icon-btn"
                    title={t('exportProject')}
                    aria-label={`${t('exportProject')}: ${proj.name}`}
                    onClick={() => onExportProject(proj)}
                  >
                    <Download size={14} />
                  </button>
                  {projects.length > 1 && (
                    <button
                      type="button"
                      className="row-icon-btn danger"
                      title={t('deleteProject')}
                      aria-label={`${t('deleteProject')}: ${proj.name}`}
                      onClick={() => onDeleteProject(proj.id)}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      {/* Rename Active & Import/Export */}
      {activeProject && (
        <div className="panel-section">
          <h3 className="section-title">{t('activeProjectSettings')}</h3>
          <div className="inspector-field">
            <label htmlFor="active-proj-name">{t('projectName')}</label>
            <input
              id="active-proj-name"
              type="text"
              className="text-input"
              value={activeProject.name}
              onChange={(e) => onRenameProject(activeProject.id, e.target.value)}
            />
          </div>

          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            className="sr-only"
            onChange={handleImport}
          />
          <div className="btn-row compact-top">
            <button
              type="button"
              className="secondary-btn"
              onClick={() => onExportProject(activeProject)}
            >
              <Download size={14} />
              <span>{t('exportJson')}</span>
            </button>
            <button
              type="button"
              className="ghost-btn"
              onClick={() => fileRef.current?.click()}
            >
              <Upload size={14} />
              <span>{t('importJson')}</span>
            </button>
          </div>
          {importError && <p className="error-note">{importError}</p>}
        </div>
      )}
    </div>
  );
};
