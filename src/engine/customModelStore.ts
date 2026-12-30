import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import type { SceneObject } from '../types';

const MAX_MODEL_BYTES = 25 * 1024 * 1024; // 25 MB safety limit
const ALLOWED_EXTENSIONS = new Set(['obj', 'glb', 'gltf']);

const IDB_NAME = 'sombra_solar_models_db';
const IDB_STORE = 'models';
const IDB_VERSION = 1;

export interface UploadedModelEntry {
  id: string;
  name: string;
  ext: string;
  template: THREE.Group;
  naturalSize: { width: number; depth: number; height: number };
  rawBytes?: ArrayBuffer;
}

export interface EmbeddedModelData {
  id: string;
  name: string;
  ext: string;
  dataBase64: string;
}

interface StoredModelRecord {
  id: string;
  name: string;
  ext: string;
  rawBytes: ArrayBuffer;
}

const registry = new Map<string, UploadedModelEntry>();

export function getUploadedModel(id: string): UploadedModelEntry | undefined {
  return registry.get(id);
}

export function hasUploadedModel(id: string): boolean {
  return registry.has(id);
}

export function listUploadedModels(): UploadedModelEntry[] {
  return Array.from(registry.values());
}

/** Open the IndexedDB used to persist uploaded 3D model binaries across reloads */
function openModelsDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function persistModelRecord(record: StoredModelRecord): Promise<void> {
  const db = await openModelsDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore IndexedDB quota/private-mode errors gracefully
  } finally {
    db.close();
  }
}

async function readAllModelRecords(): Promise<StoredModelRecord[]> {
  const db = await openModelsDb();
  if (!db) return [];
  try {
    return await new Promise<StoredModelRecord[]>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  } finally {
    db.close();
  }
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

/**
 * Normalize an arbitrary loaded 3D mesh group so its bottom rests on y = 0,
 * centered on x = 0, z = 0, and every mesh casts & receives shadows.
 */
function normalizeModelGroup(raw: THREE.Object3D): {
  group: THREE.Group;
  naturalSize: { width: number; depth: number; height: number };
} {
  const wrapper = new THREE.Group();
  wrapper.add(raw);
  wrapper.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(wrapper);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  // Guard degenerate models
  const maxDim = Math.max(size.x, size.y, size.z, 0.001);
  // If model looks like millimeters/centimeters (huge) or tiny, scale reasonably to ~5m tall max
  let scaleFactor = 1;
  if (maxDim > 40 || maxDim < 0.5) {
    scaleFactor = 5 / maxDim;
  }

  raw.position.set(
    -center.x * scaleFactor,
    -box.min.y * scaleFactor,
    -center.z * scaleFactor
  );
  raw.scale.multiplyScalar(scaleFactor);

  const defaultMat = new THREE.MeshStandardMaterial({
    color: 0xdcd9d0,
    roughness: 0.72,
    metalness: 0.08,
  });

  raw.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = true;
      child.receiveShadow = true;
      if (!child.material) {
        child.material = defaultMat;
      }
    }
  });

  const normalizedW = Math.max(1, Number((size.x * scaleFactor).toFixed(2)));
  const normalizedH = Math.max(1, Number((size.y * scaleFactor).toFixed(2)));
  const normalizedD = Math.max(1, Number((size.z * scaleFactor).toFixed(2)));

  return {
    group: wrapper,
    naturalSize: { width: normalizedW, depth: normalizedD, height: normalizedH },
  };
}

async function parseModelBytes(
  ext: string,
  buffer: ArrayBuffer
): Promise<{
  group: THREE.Group;
  naturalSize: { width: number; depth: number; height: number };
}> {
  let loadedRoot: THREE.Object3D;

  if (ext === 'obj') {
    const text = new TextDecoder().decode(buffer);
    const loader = new OBJLoader();
    loadedRoot = loader.parse(text);
  } else {
    const loader = new GLTFLoader();
    loadedRoot = await new Promise<THREE.Object3D>((resolve, reject) => {
      loader.parse(
        buffer.slice(0),
        '',
        (gltf) => resolve(gltf.scene),
        (err) =>
          reject(err instanceof Error ? err : new Error('Could not parse GLTF/GLB model'))
      );
    });
  }

  return normalizeModelGroup(loadedRoot);
}

/**
 * Restore all custom 3D models previously saved in IndexedDB into the runtime registry.
 * Returns how many models were restored.
 */
export async function hydrateStoredCustomModels(): Promise<number> {
  const records = await readAllModelRecords();
  let restored = 0;

  for (const rec of records) {
    if (!rec?.id || !rec.ext || !(rec.rawBytes instanceof ArrayBuffer)) continue;
    if (!ALLOWED_EXTENSIONS.has(rec.ext)) continue;
    if (registry.has(rec.id)) continue;

    try {
      const { group, naturalSize } = await parseModelBytes(rec.ext, rec.rawBytes);
      registry.set(rec.id, {
        id: rec.id,
        name: rec.name || 'Custom Model',
        ext: rec.ext,
        template: group,
        naturalSize,
        rawBytes: rec.rawBytes,
      });
      restored++;
    } catch {
      // Skip corrupted stored record without blocking other models
    }
  }

  return restored;
}

/**
 * Parse a user-selected local .obj, .glb, or .gltf file completely client-side
 * and persist its raw binary in IndexedDB so reloads keep the 3D mesh intact.
 */
export async function loadCustomModelFile(file: File): Promise<UploadedModelEntry> {
  if (file.size > MAX_MODEL_BYTES) {
    throw new Error('Model file exceeds the 25 MB browser limit.');
  }

  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new Error('Unsupported file format. Please upload a .glb, .gltf, or .obj file.');
  }

  const rawBytes = await file.arrayBuffer();
  const { group, naturalSize } = await parseModelBytes(ext, rawBytes);
  const id = `model-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const cleanName = file.name.replace(/\.[^.]+$/, '').slice(0, 48) || 'Custom Model';

  const entry: UploadedModelEntry = {
    id,
    name: cleanName,
    ext,
    template: group,
    naturalSize,
    rawBytes,
  };
  registry.set(id, entry);
  await persistModelRecord({ id, name: cleanName, ext, rawBytes });
  return entry;
}

/**
 * Serialize all custom 3D models referenced by a project's objects so exported JSON
 * files are completely self-contained and reloadable in any browser.
 */
export function exportEmbeddedModelsForProject(objects: SceneObject[]): {
  embeddedModels: EmbeddedModelData[];
  missingCount: number;
} {
  const neededIds = new Set<string>();
  for (const obj of objects) {
    if (obj.kind === 'custom-model' && obj.customModelId) {
      neededIds.add(obj.customModelId);
    }
  }

  const embeddedModels: EmbeddedModelData[] = [];
  let missingCount = 0;

  for (const id of neededIds) {
    const entry = registry.get(id);
    if (!entry || !entry.rawBytes) {
      missingCount++;
      continue;
    }
    embeddedModels.push({
      id: entry.id,
      name: entry.name,
      ext: entry.ext,
      dataBase64: arrayBufferToBase64(entry.rawBytes),
    });
  }

  return { embeddedModels, missingCount };
}

/**
 * Decode and register embedded models from an imported project JSON,
 * persisting them into IndexedDB so they survive future reloads.
 */
export async function importEmbeddedModels(models: EmbeddedModelData[]): Promise<number> {
  let loaded = 0;
  for (const item of models) {
    if (!ALLOWED_EXTENSIONS.has(item.ext)) continue;
    try {
      const rawBytes = base64ToArrayBuffer(item.dataBase64);
      if (rawBytes.byteLength === 0 || rawBytes.byteLength > MAX_MODEL_BYTES) continue;
      const { group, naturalSize } = await parseModelBytes(item.ext, rawBytes);
      const entry: UploadedModelEntry = {
        id: item.id,
        name: item.name,
        ext: item.ext,
        template: group,
        naturalSize,
        rawBytes,
      };
      registry.set(item.id, entry);
      await persistModelRecord({ id: item.id, name: item.name, ext: item.ext, rawBytes });
      loaded++;
    } catch {
      // Skip invalid embedded model cleanly
    }
  }
  return loaded;
}

/** Clone a stored template scaled proportionally to target object dimensions */
export function instantiateCustomModel(
  modelId: string,
  width: number,
  height: number,
  depth: number
): THREE.Group | null {
  const entry = registry.get(modelId);
  if (!entry) return null;

  const clone = entry.template.clone(true);
  const sx = width / Math.max(0.1, entry.naturalSize.width);
  const sy = height / Math.max(0.1, entry.naturalSize.height);
  const sz = depth / Math.max(0.1, entry.naturalSize.depth);
  clone.scale.set(sx, sy, sz);

  clone.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
  return clone;
}
