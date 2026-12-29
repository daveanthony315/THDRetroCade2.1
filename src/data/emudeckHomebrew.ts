import { GameEntry, getFileExtension, SystemId } from '../domain/game';
import {
  CatalogSourceGroup,
  CoreStatusItem,
  PullSummary,
} from './catalogSources';
import { resolveApiUrl } from '../platform/androidBridge';

export interface EmuDeckHomebrewItem {
  id: string;
  title: string;
  fileName: string;
  folder: string;
  folderLabel: string;
  systemId: SystemId;
  sizeBytes: number;
  romPath: string;
  artworkPath: string | null;
  screenshotPath: string | null;
  sha256?: string;
  license?: string;
  sourceAttribution?: string;
  sourceGroup?: CatalogSourceGroup;
  pdromsUrl?: string;
}

export interface EmuDeckCatalogResponse {
  repo: string;
  archiveUrl: string;
  count: number;
  systemCount?: number;
  bySource?: Record<CatalogSourceGroup, number>;
  items: EmuDeckHomebrewItem[];
}

export interface CoresStatusResponse {
  total: number;
  cachedCount: number;
  ready: boolean;
  totalBytes: number;
  cores: CoreStatusItem[];
}

export interface PullAllCoresResponse extends CoresStatusResponse {
  ok: boolean;
  pulledNow: string[];
  failed: string[];
}

export interface PullAllSyncResponse {
  ok: boolean;
  summary: PullSummary;
  catalog: EmuDeckCatalogResponse;
  cores: PullAllCoresResponse;
}

let memoryCatalogCache: EmuDeckCatalogResponse | null = null;

export function getEmuDeckFileUrl(repoPath: string): string {
  return resolveApiUrl(`/api/emudeck/file?path=${encodeURIComponent(repoPath)}`);
}

export async function fetchEmuDeckCatalog(
  forceRefresh = false,
): Promise<EmuDeckCatalogResponse> {
  if (!forceRefresh && memoryCatalogCache) {
    return memoryCatalogCache;
  }

  const url = resolveApiUrl(
    `/api/emudeck/catalog${forceRefresh ? '?refresh=1' : ''}`,
  );
  const res = await fetch(url);
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (ct.includes('text/html')) {
    throw new Error('Online catalog API returned an unexpected HTML response.');
  }
  const json = (await res.json()) as EmuDeckCatalogResponse & { error?: string };
  if (!res.ok || !Array.isArray(json.items)) {
    throw new Error(
      json.error || `Online catalog request failed (${res.status}).`,
    );
  }
  memoryCatalogCache = json;
  return json;
}

export async function fetchCoresStatus(): Promise<CoresStatusResponse> {
  const res = await fetch(resolveApiUrl('/api/cores/status'));
  const json = (await res.json()) as CoresStatusResponse & { error?: string };
  if (!res.ok || !Array.isArray(json.cores)) {
    throw new Error(
      json.error || `Unable to check emulator core status (${res.status}).`,
    );
  }
  return json;
}

export async function pullSingleEmulatorCore(
  slug: string,
): Promise<{ ok: boolean; core: CoreStatusItem; status: CoresStatusResponse }> {
  const res = await fetch(
    resolveApiUrl(`/api/cores/pull/${encodeURIComponent(slug)}`),
    { method: 'POST' },
  );
  const json = (await res.json()) as {
    ok?: boolean;
    core?: CoreStatusItem;
    status?: CoresStatusResponse;
    error?: string;
  };
  if (!res.ok || !json.core || !json.status) {
    throw new Error(
      json.error || `Unable to pull emulator core "${slug}" (${res.status}).`,
    );
  }
  return { ok: Boolean(json.ok), core: json.core, status: json.status };
}

export async function pullAllEmulatorCores(): Promise<PullAllCoresResponse> {
  const res = await fetch(resolveApiUrl('/api/cores/pull-all'), {
    method: 'POST',
  });
  const json = (await res.json()) as PullAllCoresResponse & { error?: string };
  if ((!res.ok && res.status !== 207) || !Array.isArray(json.cores)) {
    throw new Error(
      json.error || `Unable to pull emulator cores (${res.status}).`,
    );
  }
  return json;
}

export async function pullAllRomsAndEmulators(): Promise<PullAllSyncResponse> {
  const res = await fetch(resolveApiUrl('/api/sync/pull-all'), {
    method: 'POST',
  });
  const json = (await res.json()) as PullAllSyncResponse & { error?: string };
  if ((!res.ok && res.status !== 207) || !json.catalog || !json.cores) {
    throw new Error(
      json.error || `Unable to pull ROM catalogs and emulators (${res.status}).`,
    );
  }
  memoryCatalogCache = json.catalog;
  return json;
}

/**
 * Streams an online catalog ROM directly into memory for immediate playback
 * without persisting large ROM binaries offline.
 */
export async function streamEmuDeckItem(item: EmuDeckHomebrewItem): Promise<{
  game: GameEntry;
  romBytes: ArrayBuffer;
}> {
  const romUrl = item.pdromsUrl
    ? resolveApiUrl(
        `/api/pdroms/download?itemUrl=${encodeURIComponent(item.pdromsUrl)}`,
      )
    : getEmuDeckFileUrl(item.romPath);
  const res = await fetch(romUrl);
  if (!res.ok) {
    const errJson = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(
      errJson.error || `Online ROM stream failed (${res.status}).`,
    );
  }
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (ct.includes('text/html')) {
    throw new Error('Online ROM endpoint returned an unexpected HTML response.');
  }

  const fileName =
    res.headers.get('x-homebrew-filename') ||
    res.headers.get('x-pdroms-filename') ||
    item.fileName ||
    'homebrew.zip';
  const romBytes = await res.arrayBuffer();
  if (romBytes.byteLength === 0) {
    throw new Error('Online ROM stream returned an empty file.');
  }

  const artPath = item.artworkPath || item.screenshotPath;
  const game = buildOnlineGameEntry({
    id: `online_emudeck_${item.id.replace(/[^a-zA-Z0-9_-]+/g, '_')}`,
    title: item.title,
    fileName,
    systemId: item.systemId,
    sizeBytes: romBytes.byteLength,
    coverUrl: artPath ? getEmuDeckFileUrl(artPath) : null,
    notes: `${item.license || 'Public Domain / Open-Source Homebrew'} — ${item.sourceAttribution || 'EmuDeck/emudeck-homebrew (Online)'}`,
    folderOrigin: item.folder,
  });

  return { game, romBytes };
}

export function buildOnlineGameEntry(params: {
  id: string;
  title: string;
  fileName: string;
  systemId: SystemId;
  sizeBytes: number;
  coverUrl?: string | null;
  notes?: string;
  folderOrigin?: string;
}): GameEntry {
  const ext = getFileExtension(params.fileName) || '.zip';
  return {
    id: params.id,
    title: params.title,
    fileName: params.fileName,
    systemId: params.systemId,
    extension: ext,
    sizeBytes: params.sizeBytes,
    sha256: `online:${params.id}`,
    headerInfo: {
      formatLabel: `${ext.replace('.', '').toUpperCase() || 'ROM'} Online Stream`,
      details: 'Streamed on demand from online catalog',
      validSignature: true,
    },
    importedAt: Date.now(),
    lastPlayedAt: Date.now(),
    favorite: false,
    notes: params.notes ?? '',
    customCoverDataUrl: params.coverUrl ?? null,
    lockedOffline: false,
    folderOrigin: params.folderOrigin,
  };
}
