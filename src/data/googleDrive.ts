import {
  ALL_SUPPORTED_EXTENSIONS,
  deriveGameTitle,
  GameEntry,
  getFileExtension,
  resolveSystemFromPath,
  SystemId,
} from '../domain/game.ts';
import { buildOnlineGameEntry } from './emudeckHomebrew.ts';

export const DEFAULT_GOOGLE_DRIVE_FOLDER_ID =
  '1p6JcFNv2-pX__M1SDDxVmhzfnXRI4bkJ';

export const DEFAULT_GOOGLE_DRIVE_FOLDER_URL = `https://drive.google.com/drive/folders/${DEFAULT_GOOGLE_DRIVE_FOLDER_ID}?usp=drive_link`;

const DRIVE_FOLDER_STORAGE_KEY = 'classic_arcade_google_drive_folder_v1';
const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';
const DRIVE_SHORTCUT_MIME = 'application/vnd.google-apps.shortcut';

const ARTWORK_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const IGNORED_DOC_FILENAMES = new Set([
  'readme.md',
  'license.md',
  'changelog.md',
  'contributing.md',
  'history.md',
  'notes.md',
  'index.md',
]);
const IGNORED_EXTENSIONS = new Set([
  '.txt',
  '.nfo',
  '.pdf',
  '.doc',
  '.docx',
  '.json',
  '.xml',
  '.html',
  '.htm',
  '.css',
  '.js',
  '.ts',
  '.py',
  '.sh',
  '.bat',
  '.exe',
  '.apk',
  '.dmg',
  '.srm',
  '.sav',
  '.state',
  '.cfg',
  '.ini',
  '.ds_store',
]);

const MAX_DRIVE_SCAN_DEPTH = 6;
const MAX_DRIVE_FOLDERS = 90;
const MAX_STREAM_ROM_BYTES = 128 * 1024 * 1024; // 128 MB cap for in-browser streaming

export class DriveAuthExpiredError extends Error {
  constructor(message = 'Your Google Drive session expired. Sign in again to continue.') {
    super(message);
    this.name = 'DriveAuthExpiredError';
  }
}

export interface GoogleDriveFolderMeta {
  id: string;
  name: string;
  webViewLink?: string;
}

export interface DriveRawEntry {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  folderPath: string;
  modifiedTime?: string;
  webViewLink?: string;
  thumbnailLink?: string;
}

export interface GoogleDriveRomItem {
  id: string;
  fileId: string;
  title: string;
  fileName: string;
  folderPath: string;
  fullPath: string;
  sizeBytes: number;
  systemId: SystemId;
  extension: string;
  modifiedTime?: string;
  webViewLink?: string;
  thumbnailLink?: string | null;
}

export interface GoogleDriveScanResult {
  rootFolder: GoogleDriveFolderMeta;
  romItems: GoogleDriveRomItem[];
  otherFiles: DriveRawEntry[];
  foldersScanned: number;
  totalFilesScanned: number;
  truncated: boolean;
}

export function loadGoogleDriveFolderId(): string {
  try {
    const saved = localStorage.getItem(DRIVE_FOLDER_STORAGE_KEY)?.trim();
    return saved && /^[A-Za-z0-9_-]{10,}$/.test(saved)
      ? saved
      : DEFAULT_GOOGLE_DRIVE_FOLDER_ID;
  } catch {
    return DEFAULT_GOOGLE_DRIVE_FOLDER_ID;
  }
}

export function saveGoogleDriveFolderId(folderId: string): void {
  try {
    const clean = folderId.trim();
    if (!clean) {
      localStorage.removeItem(DRIVE_FOLDER_STORAGE_KEY);
    } else {
      localStorage.setItem(DRIVE_FOLDER_STORAGE_KEY, clean);
    }
  } catch {
    // Ignore storage errors
  }
}

/**
 * Extracts a Google Drive folder ID from a Drive URL or raw ID string.
 */
export function parseGoogleDriveFolderInput(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // https://drive.google.com/drive/folders/<ID> or /drive/u/0/folders/<ID>
  const foldersMatch = trimmed.match(
    /drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/([A-Za-z0-9_-]{10,})/i,
  );
  if (foldersMatch?.[1]) {
    return foldersMatch[1];
  }

  // https://drive.google.com/open?id=<ID> or ?id=<ID>
  const queryIdMatch = trimmed.match(
    /drive\.google\.com\/.*[?&]id=([A-Za-z0-9_-]{10,})/i,
  );
  if (queryIdMatch?.[1]) {
    return queryIdMatch[1];
  }

  // Raw Drive folder ID
  if (/^[A-Za-z0-9_-]{10,128}$/.test(trimmed)) {
    return trimmed;
  }

  return null;
}

function normalizeArtworkStem(fileName: string): string {
  return fileName
    .replace(/\.[^.]+$/, '')
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/\s*\[[^\]]*\]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

/**
 * Determines which SystemId a Drive file belongs to using its extension and enclosing folder path.
 */
export function resolveDriveRomSystem(
  fileName: string,
  folderPath: string,
): SystemId | null {
  const ext = getFileExtension(fileName);
  if (!ext || IGNORED_EXTENSIONS.has(ext) || ARTWORK_EXTENSIONS.has(ext)) {
    return null;
  }

  const lowerName = fileName.toLowerCase();
  if (
    IGNORED_DOC_FILENAMES.has(lowerName) ||
    lowerName.includes('bios') ||
    lowerName.startsWith('scph') ||
    lowerName === 'neogeo.zip' ||
    lowerName === 'gba_bios.bin'
  ) {
    return null;
  }

  const virtualPath = folderPath ? `${folderPath}/${fileName}` : fileName;
  const pathSystem = resolveSystemFromPath(virtualPath);

  // Unambiguous console extensions take precedence
  if (ext === '.nes' || ext === '.unf' || ext === '.fds') return SystemId.NES;
  if (ext === '.sfc' || ext === '.smc' || ext === '.fig' || ext === '.swc') {
    return SystemId.SNES;
  }
  if (ext === '.gba') return SystemId.GBA;
  if (ext === '.gbc') return SystemId.GBC;
  if (ext === '.gb') return pathSystem === SystemId.GBC ? SystemId.GBC : SystemId.GB;
  if (ext === '.gg') return SystemId.GAMEGEAR;
  if (ext === '.md' || ext === '.gen' || ext === '.smd' || ext === '.sms') {
    return SystemId.GENESIS;
  }
  if (ext === '.a26' || ext === '.2600') return SystemId.ATARI2600;
  if (ext === '.a52' || ext === '.5200' || ext === '.car') return SystemId.ATARI5200;
  if (ext === '.a78' || ext === '.7800') return SystemId.ATARI7800;
  if (ext === '.lnx' || ext === '.lyx' || ext === '.o') return SystemId.ATARILYNX;
  if (ext === '.dsk' || ext === '.cdt' || ext === '.sna' || ext === '.cpr') {
    return SystemId.AMSTRADCPC;
  }
  if (ext === '.ngc' || ext === '.ngp' || ext === '.npc') return SystemId.NGPC;
  if (ext === '.pce' || ext === '.sgx') return SystemId.PCENGINE;
  if (ext === '.pbp' || ext === '.iso') return SystemId.PLAYSTATION;
  if (ext === '.cue') {
    return pathSystem === SystemId.PCENGINE ? SystemId.PCENGINE : SystemId.PLAYSTATION;
  }
  if (ext === '.chd') {
    return pathSystem ?? SystemId.PLAYSTATION;
  }
  if (ext === '.bin') {
    if (pathSystem) return pathSystem;
    return SystemId.GENESIS;
  }
  if (ext === '.zip' || ext === '.7z') {
    if (pathSystem) return pathSystem;
    return SystemId.ARCADE;
  }

  if (ALL_SUPPORTED_EXTENSIONS.includes(ext) && pathSystem) {
    return pathSystem;
  }

  return null;
}

/**
 * Pure indexer: converts scanned Drive file entries into playable GoogleDriveRomItem entries
 * and pairs matching cover artwork images if present.
 */
export function indexDriveTreeToRomCatalog(
  entries: DriveRawEntry[],
): { romItems: GoogleDriveRomItem[]; otherFiles: DriveRawEntry[] } {
  const artworkByFolderAndStem = new Map<string, string>();
  const artworkByStem = new Map<string, string>();

  for (const entry of entries) {
    const ext = getFileExtension(entry.name);
    if (!ARTWORK_EXTENSIONS.has(ext) || !entry.thumbnailLink) continue;
    const stem = normalizeArtworkStem(entry.name);
    if (!stem) continue;
    const folderKey = entry.folderPath.toLowerCase();
    artworkByFolderAndStem.set(`${folderKey}::${stem}`, entry.thumbnailLink);
    if (!artworkByStem.has(stem)) {
      artworkByStem.set(stem, entry.thumbnailLink);
    }
  }

  const romItems: GoogleDriveRomItem[] = [];
  const otherFiles: DriveRawEntry[] = [];
  const seenFileIds = new Set<string>();

  for (const entry of entries) {
    if (seenFileIds.has(entry.id)) continue;
    seenFileIds.add(entry.id);

    const systemId = resolveDriveRomSystem(entry.name, entry.folderPath);
    if (!systemId) {
      otherFiles.push(entry);
      continue;
    }

    const ext = getFileExtension(entry.name);
    const stem = normalizeArtworkStem(entry.name);
    const folderKey = entry.folderPath.toLowerCase();
    const matchedArt =
      artworkByFolderAndStem.get(`${folderKey}::${stem}`) ??
      artworkByStem.get(stem) ??
      null;

    romItems.push({
      id: `gdrive_${entry.id}`,
      fileId: entry.id,
      title: deriveGameTitle(entry.name),
      fileName: entry.name,
      folderPath: entry.folderPath,
      fullPath: entry.folderPath ? `${entry.folderPath}/${entry.name}` : entry.name,
      sizeBytes: entry.sizeBytes,
      systemId,
      extension: ext,
      modifiedTime: entry.modifiedTime,
      webViewLink: entry.webViewLink,
      thumbnailLink: matchedArt,
    });
  }

  romItems.sort((a, b) => a.title.localeCompare(b.title));
  otherFiles.sort((a, b) => a.name.localeCompare(b.name));
  return { romItems, otherFiles };
}

interface RawDriveApiFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
  thumbnailLink?: string;
  shortcutDetails?: {
    targetId?: string;
    targetMimeType?: string;
  };
}

async function driveFetchJson<T>(url: string, accessToken: string): Promise<T> {
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
  });

  if (res.status === 401) {
    throw new DriveAuthExpiredError();
  }
  if (res.status === 403) {
    const body = (await res.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    throw new Error(
      body.error?.message ||
        'Access denied to this Google Drive folder. Verify that your signed-in Google account has permission to view it.',
    );
  }
  if (res.status === 404) {
    throw new Error(
      'Google Drive folder not found. Check the folder link or confirm it is shared with your signed-in Google account.',
    );
  }
  if (!res.ok) {
    throw new Error(`Google Drive request failed (${res.status}).`);
  }
  return (await res.json()) as T;
}

export async function fetchDriveFolderMetadata(
  folderId: string,
  accessToken: string,
): Promise<GoogleDriveFolderMeta> {
  const params = new URLSearchParams({
    fields: 'id,name,mimeType,webViewLink',
    supportsAllDrives: 'true',
  });
  const data = await driveFetchJson<RawDriveApiFile>(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}?${params.toString()}`,
    accessToken,
  );
  return {
    id: data.id,
    name: data.name || 'Google Drive Folder',
    webViewLink: data.webViewLink,
  };
}

async function listDriveFolderChildren(
  folderId: string,
  accessToken: string,
): Promise<RawDriveApiFile[]> {
  const files: RawDriveApiFile[] = [];
  let pageToken: string | undefined;
  let pages = 0;

  do {
    const params = new URLSearchParams({
      q: `'${folderId.replace(/'/g, "\\'")}' in parents and trashed = false`,
      fields:
        'nextPageToken,files(id,name,mimeType,size,modifiedTime,webViewLink,thumbnailLink,shortcutDetails)',
      pageSize: '200',
      orderBy: 'folder,name',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    });
    if (pageToken) {
      params.set('pageToken', pageToken);
    }

    const data = await driveFetchJson<{
      files?: RawDriveApiFile[];
      nextPageToken?: string;
    }>(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, accessToken);

    if (Array.isArray(data.files)) {
      files.push(...data.files);
    }
    pageToken = data.nextPageToken;
    pages += 1;
  } while (pageToken && pages < 15);

  return files;
}

export async function scanGoogleDriveRomLibrary(
  rootFolderId: string,
  accessToken: string,
  onProgress?: (status: { foldersScanned: number; filesFound: number }) => void,
): Promise<GoogleDriveScanResult> {
  const rootFolder = await fetchDriveFolderMetadata(rootFolderId, accessToken);

  const visitedFolders = new Set<string>([rootFolderId]);
  const queue: Array<{ id: string; path: string; depth: number }> = [
    { id: rootFolderId, path: '', depth: 0 },
  ];
  const rawEntries: DriveRawEntry[] = [];
  let foldersScanned = 0;
  let truncated = false;

  while (queue.length > 0 && foldersScanned < MAX_DRIVE_FOLDERS) {
    const batch = queue.splice(0, 4);
    const results = await Promise.all(
      batch.map(async (node) => {
        const children = await listDriveFolderChildren(node.id, accessToken);
        return { node, children };
      }),
    );

    for (const { node, children } of results) {
      foldersScanned += 1;

      for (const child of children) {
        const isShortcut = child.mimeType === DRIVE_SHORTCUT_MIME;
        const resolvedId =
          isShortcut && child.shortcutDetails?.targetId
            ? child.shortcutDetails.targetId
            : child.id;
        const resolvedMime =
          isShortcut && child.shortcutDetails?.targetMimeType
            ? child.shortcutDetails.targetMimeType
            : child.mimeType;

        if (resolvedMime === DRIVE_FOLDER_MIME) {
          if (
            node.depth < MAX_DRIVE_SCAN_DEPTH &&
            !visitedFolders.has(resolvedId)
          ) {
            visitedFolders.add(resolvedId);
            const nextPath = node.path ? `${node.path}/${child.name}` : child.name;
            queue.push({ id: resolvedId, path: nextPath, depth: node.depth + 1 });
          }
          continue;
        }

        // Skip Google Docs/Sheets/Slides native workspace files that cannot be downloaded as binary ROMs
        if (resolvedMime.startsWith('application/vnd.google-apps.')) {
          continue;
        }

        rawEntries.push({
          id: resolvedId,
          name: child.name,
          mimeType: resolvedMime,
          sizeBytes: Number(child.size || 0),
          folderPath: node.path,
          modifiedTime: child.modifiedTime,
          webViewLink: child.webViewLink,
          thumbnailLink: child.thumbnailLink,
        });
      }
    }

    onProgress?.({ foldersScanned, filesFound: rawEntries.length });
  }

  if (queue.length > 0) {
    truncated = true;
  }

  const { romItems, otherFiles } = indexDriveTreeToRomCatalog(rawEntries);

  return {
    rootFolder,
    romItems,
    otherFiles,
    foldersScanned,
    totalFilesScanned: rawEntries.length,
    truncated,
  };
}

export async function streamGoogleDriveFileBytes(
  fileId: string,
  accessToken: string,
): Promise<ArrayBuffer> {
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (res.status === 401) {
    throw new DriveAuthExpiredError();
  }
  if (res.status === 403) {
    throw new Error(
      'Google Drive denied download access for this file. Check sharing permissions on the folder.',
    );
  }
  if (!res.ok) {
    throw new Error(`Failed to stream file from Google Drive (${res.status}).`);
  }

  const declaredSize = Number(res.headers.get('content-length') || 0);
  if (declaredSize > MAX_STREAM_ROM_BYTES) {
    throw new Error('ROM file exceeds the 128 MB browser streaming limit.');
  }

  const bytes = await res.arrayBuffer();
  if (bytes.byteLength === 0) {
    throw new Error('Google Drive returned an empty ROM file.');
  }
  if (bytes.byteLength > MAX_STREAM_ROM_BYTES) {
    throw new Error('ROM file exceeds the 128 MB browser streaming limit.');
  }
  return bytes;
}

export async function streamGoogleDriveRom(
  item: GoogleDriveRomItem,
  accessToken: string,
): Promise<{ game: GameEntry; romBytes: ArrayBuffer }> {
  const romBytes = await streamGoogleDriveFileBytes(item.fileId, accessToken);
  const game = buildOnlineGameEntry({
    id: `online_${item.id}`,
    title: item.title,
    fileName: item.fileName,
    systemId: item.systemId,
    sizeBytes: romBytes.byteLength || item.sizeBytes,
    notes: `Streamed online from Google Drive (${item.fullPath})`,
    coverUrl: item.thumbnailLink ?? null,
    folderOrigin: item.folderPath || 'Google Drive',
  });

  return { game, romBytes };
}

export async function downloadGoogleDriveRomAsFile(
  item: GoogleDriveRomItem,
  accessToken: string,
): Promise<File> {
  const romBytes = await streamGoogleDriveFileBytes(item.fileId, accessToken);
  return new File([romBytes], item.fileName, {
    type: 'application/octet-stream',
  });
}
