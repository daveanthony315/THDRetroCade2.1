import { useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cloud,
  Download,
  ExternalLink,
  FolderOpen,
  HardDrive,
  LogOut,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
} from 'lucide-react';
import {
  formatBytes,
  GameEntry,
  SYSTEM_BY_ID,
  SystemId,
} from '../domain/game';
import {
  DEFAULT_GOOGLE_DRIVE_FOLDER_ID,
  DEFAULT_GOOGLE_DRIVE_FOLDER_URL,
  downloadGoogleDriveRomAsFile,
  DriveAuthExpiredError,
  DriveRawEntry,
  GoogleDriveFolderMeta,
  GoogleDriveRomItem,
  parseGoogleDriveFolderInput,
  streamGoogleDriveRom,
} from '../data/googleDrive';
import { isCoreRunnable } from '../emulation/emulatorCore';
import { GoogleSignInButton } from './GoogleSignInButton';

interface GoogleDriveViewProps {
  isCheckingAuth: boolean;
  needsAuth: boolean;
  isLoggingIn: boolean;
  authNotice: string | null;
  user: User | null;
  accessToken: string | null;
  folderId: string;
  folderMeta: GoogleDriveFolderMeta | null;
  driveRoms: GoogleDriveRomItem[];
  otherFiles: DriveRawEntry[];
  scanning: boolean;
  scanProgress: { foldersScanned: number; filesFound: number } | null;
  scanError: string | null;
  truncated: boolean;
  games: GameEntry[];
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onChangeFolderId: (nextFolderId: string) => void;
  onRescan: () => Promise<void>;
  onAuthExpired: (message?: string) => void;
  onImportRemoteFile: (
    file: File,
    options?: { systemOverride?: SystemId; customTitle?: string },
  ) => Promise<GameEntry | null>;
  onLaunchGame: (game: GameEntry) => void;
  onLaunchOnlineGame: (game: GameEntry, romBytes: ArrayBuffer) => void;
}

export function GoogleDriveView({
  isCheckingAuth,
  needsAuth,
  isLoggingIn,
  authNotice,
  user,
  accessToken,
  folderId,
  folderMeta,
  driveRoms,
  otherFiles,
  scanning,
  scanProgress,
  scanError,
  truncated,
  games,
  onSignIn,
  onSignOut,
  onChangeFolderId,
  onRescan,
  onAuthExpired,
  onImportRemoteFile,
  onLaunchGame,
  onLaunchOnlineGame,
}: GoogleDriveViewProps) {
  const [editingFolder, setEditingFolder] = useState(false);
  const [folderInput, setFolderInput] = useState(
    `https://drive.google.com/drive/folders/${folderId}`,
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [systemFilter, setSystemFilter] = useState<SystemId | 'ALL'>('ALL');
  const [busyFileId, setBusyFileId] = useState<string | null>(null);
  const [savingFileId, setSavingFileId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showOtherFiles, setShowOtherFiles] = useState(false);

  const folderExternalUrl =
    folderMeta?.webViewLink ||
    `https://drive.google.com/drive/folders/${folderId}`;

  const runnableRoms = useMemo(
    () => driveRoms.filter((r) => isCoreRunnable(r.systemId)),
    [driveRoms],
  );

  const systemCounts = useMemo(() => {
    const map = new Map<SystemId, number>();
    for (const item of driveRoms) {
      map.set(item.systemId, (map.get(item.systemId) ?? 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [driveRoms]);

  const filteredRoms = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return driveRoms.filter((item) => {
      if (systemFilter !== 'ALL' && item.systemId !== systemFilter) return false;
      if (!q) return true;
      const sysName = SYSTEM_BY_ID[item.systemId]?.shortName.toLowerCase() ?? '';
      return (
        item.title.toLowerCase().includes(q) ||
        item.fileName.toLowerCase().includes(q) ||
        item.folderPath.toLowerCase().includes(q) ||
        sysName.includes(q)
      );
    });
  }, [driveRoms, searchQuery, systemFilter]);

  const findLocalGame = (fileName: string): GameEntry | null =>
    games.find(
      (g) => g.fileName.trim().toLowerCase() === fileName.trim().toLowerCase(),
    ) ?? null;

  const handleApplyFolder = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseGoogleDriveFolderInput(folderInput);
    if (!parsed) {
      setFormError(
        'Paste a valid Google Drive folder link (drive.google.com/drive/folders/...) or folder ID.',
      );
      return;
    }
    setFormError(null);
    setSystemFilter('ALL');
    setSearchQuery('');
    onChangeFolderId(parsed);
    setEditingFolder(false);
  };

  const handleResetDefaultFolder = () => {
    setFormError(null);
    setFolderInput(DEFAULT_GOOGLE_DRIVE_FOLDER_URL);
    setSystemFilter('ALL');
    setSearchQuery('');
    onChangeFolderId(DEFAULT_GOOGLE_DRIVE_FOLDER_ID);
    setEditingFolder(false);
  };

  const handlePlayRom = async (item: GoogleDriveRomItem) => {
    const existing = findLocalGame(item.fileName);
    if (existing) {
      onLaunchGame(existing);
      return;
    }
    if (!accessToken) {
      onAuthExpired('Sign in with Google Drive to stream this title.');
      return;
    }

    setBusyFileId(item.fileId);
    setActionError(null);
    try {
      const { game, romBytes } = await streamGoogleDriveRom(item, accessToken);
      onLaunchOnlineGame(game, romBytes);
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        onAuthExpired(err.message);
        return;
      }
      setActionError(
        err instanceof Error
          ? err.message
          : `Unable to stream ${item.title} from Google Drive.`,
      );
    } finally {
      setBusyFileId(null);
    }
  };

  const handleSaveToLocalVault = async (item: GoogleDriveRomItem) => {
    if (!accessToken) {
      onAuthExpired('Sign in with Google Drive to import this ROM.');
      return;
    }

    setSavingFileId(item.fileId);
    setActionError(null);
    try {
      const file = await downloadGoogleDriveRomAsFile(item, accessToken);
      await onImportRemoteFile(file, {
        systemOverride: item.systemId,
        customTitle: item.title,
      });
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        onAuthExpired(err.message);
        return;
      }
      setActionError(
        err instanceof Error
          ? err.message
          : `Unable to import ${item.title} into local vault.`,
      );
    } finally {
      setSavingFileId(null);
    }
  };

  // 1. Auth checking skeleton
  if (isCheckingAuth) {
    return (
      <div className="retro-panel rounded-xl p-6 space-y-4">
        <div className="h-5 w-48 rounded bg-white/10 animate-pulse mx-auto" />
        <div className="h-3 w-72 rounded bg-white/10 animate-pulse mx-auto" />
        <div className="grid grid-cols-2 gap-3 pt-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="h-24 rounded-xl bg-white/[0.06] animate-pulse"
            />
          ))}
        </div>
      </div>
    );
  }

  // 2. Signed-out connect gate (real Workspace auth required, zero fake data)
  if (needsAuth || !accessToken) {
    return (
      <div className="retro-panel rounded-xl p-6 sm:p-8 text-center space-y-5 max-w-2xl mx-auto">
        <div className="w-14 h-14 rounded-2xl bg-[#00F0FF]/15 border border-[#00F0FF]/40 flex items-center justify-center mx-auto shadow-[0_0_24px_rgba(0,240,255,0.2)]">
          <HardDrive className="w-7 h-7 text-[#00F0FF]" />
        </div>

        <div className="space-y-2">
          <h2 className="text-xl font-bold text-white tracking-tight">
            Connect Google Drive Online Library
          </h2>
          <p className="text-xs sm:text-sm text-slate-200 leading-relaxed max-w-lg mx-auto">
            Sign in with Google to browse your shared Google Drive folder (read-only),
            automatically classify console and arcade ROMs across subfolders, and
            stream titles directly into THDR RetroCade on demand.
          </p>
        </div>

        <div className="rounded-xl bg-[#0B1028]/85 border border-[#20E6D2]/30 px-4 py-3 text-left space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#72FFF0]">
              Target Google Drive Folder
            </span>
            <a
              href={folderExternalUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-300 hover:text-amber-200 whitespace-nowrap shrink-0"
            >
              Open Folder
              <ExternalLink className="w-3 h-3 shrink-0" />
            </a>
          </div>
          <div className="text-xs font-mono text-slate-200 break-all">
            {folderId}
          </div>
        </div>

        {authNotice && (
          <div className="rounded-xl bg-amber-950/70 border border-amber-400/60 px-4 py-2.5 text-xs text-amber-100 flex items-center justify-center gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-300 shrink-0" />
            <span>{authNotice}</span>
          </div>
        )}

        <div className="flex flex-col items-center gap-3 pt-1">
          <GoogleSignInButton
            onClick={() => void onSignIn()}
            disabled={isLoggingIn}
            label={isLoggingIn ? 'Signing in...' : 'Sign in with Google'}
          />
          <p className="text-[11px] text-slate-300 max-w-md">
            Read-only access to Google Drive. ROM files stream directly into your
            browser memory and are never uploaded to external servers.
          </p>
        </div>
      </div>
    );
  }

  // 3. Authenticated Google Drive online ROM library
  return (
    <div className="space-y-4">
      {/* Connected Drive Header */}
      <div className="retro-panel rounded-xl p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <Cloud className="w-4 h-4 text-[#00F0FF] shrink-0" />
              <h2 className="text-base sm:text-lg font-bold text-white truncate">
                {folderMeta?.name || 'Google Drive ROM Library'}
              </h2>
              <a
                href={folderExternalUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#72FFF0] hover:text-white"
              >
                Open in Drive
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
            <p className="text-xs text-slate-300">
              Signed in as{' '}
              <span className="text-white font-semibold">
                {user?.email || user?.displayName || 'Google Account'}
              </span>{' '}
              · {driveRoms.length} ROM{driveRoms.length === 1 ? '' : 's'} detected (
              {runnableRoms.length} playable online) across {systemCounts.length}{' '}
              system{systemCounts.length === 1 ? '' : 's'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void onRescan()}
              disabled={scanning}
              className="min-h-[36px] retro-btn-gold inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg disabled:opacity-60"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`}
              />
              {scanning ? 'Scanning...' : 'Rescan Folder'}
            </button>

            <button
              type="button"
              onClick={() => {
                setFolderInput(`https://drive.google.com/drive/folders/${folderId}`);
                setFormError(null);
                setEditingFolder((v) => !v);
              }}
              className="min-h-[36px] retro-btn-cobalt inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-[#72FFF0] rounded-lg"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              Change Folder
            </button>

            <button
              type="button"
              onClick={() => void onSignOut()}
              className="min-h-[36px] retro-btn-cobalt inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-200 hover:text-white rounded-lg"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>

        {/* Inline Change Folder Form */}
        {editingFolder && (
          <form
            onSubmit={handleApplyFolder}
            className="pt-3 border-t border-white/15 space-y-2.5"
          >
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-200">
                Google Drive Folder Link or ID
              </span>
              <input
                type="text"
                value={folderInput}
                onChange={(e) => setFolderInput(e.target.value)}
                placeholder="https://drive.google.com/drive/folders/..."
                className="w-full px-3 py-2 rounded-lg bg-[#090D22]/90 border border-[#20E6D2]/40 text-xs font-mono text-white placeholder:text-slate-400 focus:outline-none focus:border-[#00F0FF]"
              />
            </label>
            {formError && (
              <p className="text-xs text-amber-300">{formError}</p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleResetDefaultFolder}
                className="text-xs font-semibold text-[#72FFF0] hover:underline"
              >
                Reset to Shared Folder ({DEFAULT_GOOGLE_DRIVE_FOLDER_ID.slice(0, 10)}…)
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingFolder(false)}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-300 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="retro-btn-gold px-3.5 py-1.5 rounded-lg text-xs font-bold"
                >
                  Load Folder
                </button>
              </div>
            </div>
          </form>
        )}

        {/* Scan Progress / Warnings / Errors */}
        {scanning && (
          <div className="rounded-lg bg-[#0A1330]/90 border border-[#00F0FF]/40 px-3.5 py-2.5 text-xs text-[#8CFFF5] flex items-center justify-between gap-2">
            <span>
              Indexing Google Drive subfolders for playable ROMs...
            </span>
            {scanProgress && (
              <span className="font-mono tabular-nums shrink-0">
                {scanProgress.foldersScanned} folders · {scanProgress.filesFound}{' '}
                files
              </span>
            )}
          </div>
        )}

        {truncated && !scanning && (
          <div className="rounded-lg bg-amber-950/60 border border-amber-400/50 px-3.5 py-2 text-xs text-amber-100">
            Folder scan reached the 90-subfolder browser limit. Point directly to a
            specific console subfolder if some titles were not listed.
          </div>
        )}

        {(scanError || actionError) && (
          <div className="rounded-lg bg-rose-950/75 border border-rose-400/60 px-3.5 py-2.5 text-xs text-rose-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <span>{actionError || scanError}</span>
            <button
              type="button"
              onClick={() => {
                setActionError(null);
                void onRescan();
              }}
              className="retro-btn-cobalt px-3 py-1 rounded text-xs font-bold text-amber-200 self-start sm:self-auto shrink-0"
            >
              Retry
            </button>
          </div>
        )}
      </div>

      {/* System Filter Chips & Search */}
      {driveRoms.length > 0 && (
        <div className="space-y-2.5">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={`Search ${driveRoms.length} Google Drive titles...`}
              className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#0D1128]/90 border border-[#20E6D2]/35 text-xs sm:text-sm text-white placeholder:text-slate-400 focus:outline-none focus:border-[#00F0FF]"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setSystemFilter('ALL')}
              className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-bold transition-all ${
                systemFilter === 'ALL' ? 'tab-3d-active' : 'tab-3d-idle'
              }`}
            >
              All ({driveRoms.length})
            </button>
            {systemCounts.map(([sysId, count]) => {
              const sys = SYSTEM_BY_ID[sysId];
              const active = systemFilter === sysId;
              return (
                <button
                  key={sysId}
                  type="button"
                  onClick={() => setSystemFilter(sysId)}
                  className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-bold transition-all ${
                    active ? 'tab-3d-active' : 'tab-3d-idle'
                  }`}
                >
                  {sys?.shortName ?? sysId} ({count})
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Loading Skeleton Grid */}
      {scanning && driveRoms.length === 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="retro-card-glass rounded-xl p-4 h-36 animate-pulse space-y-3"
            >
              <div className="h-4 w-2/3 rounded bg-white/10" />
              <div className="h-3 w-1/2 rounded bg-white/10" />
              <div className="h-8 w-full rounded bg-white/10 mt-auto" />
            </div>
          ))}
        </div>
      )}

      {/* Empty State */}
      {!scanning && !scanError && driveRoms.length === 0 && (
        <div className="retro-panel rounded-xl p-6 text-center space-y-2.5">
          <FolderOpen className="w-8 h-8 text-slate-400 mx-auto" />
          <h3 className="text-sm font-bold text-white">
            No supported ROM files found in this folder
          </h3>
          <p className="text-xs text-slate-300 max-w-md mx-auto leading-relaxed">
            Make sure the folder contains supported ROM extensions (.nes, .sfc,
            .smc, .gb, .gbc, .gba, .md, .gen, .gg, .pce, .ngc, .lnx, .pbp, .iso,
            .chd, or arcade .zip archives) or click{' '}
            <span className="text-[#72FFF0] font-semibold">Change Folder</span> to
            select another Google Drive folder.
          </p>
        </div>
      )}

      {/* Filtered Empty State */}
      {!scanning && driveRoms.length > 0 && filteredRoms.length === 0 && (
        <div className="retro-panel rounded-xl p-5 text-center text-xs text-slate-300">
          No Google Drive titles match &ldquo;{searchQuery}&rdquo;.
        </div>
      )}

      {/* Playable Google Drive ROM Grid */}
      {filteredRoms.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {filteredRoms.map((item) => {
            const sys = SYSTEM_BY_ID[item.systemId];
            const runnable = isCoreRunnable(item.systemId);
            const localMatch = findLocalGame(item.fileName);
            const isStreaming = busyFileId === item.fileId;
            const isSaving = savingFileId === item.fileId;

            return (
              <article
                key={item.id}
                className="retro-card-glass rounded-xl p-3.5 flex flex-col justify-between gap-3"
              >
                <div className="flex items-start gap-3">
                  {item.thumbnailLink ? (
                    <img
                      src={item.thumbnailLink}
                      alt={`${item.title} cover`}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                      className="w-12 h-14 rounded-lg object-cover border border-white/15 shrink-0 bg-[#080B1C]"
                    />
                  ) : (
                    <div className="w-12 h-14 rounded-lg bg-[#0B112B] border border-[#20E6D2]/30 flex flex-col items-center justify-center shrink-0 text-center px-1">
                      <span className="text-[9px] font-mono font-bold text-[#72FFF0] uppercase leading-tight">
                        {sys?.shortName ?? item.systemId}
                      </span>
                      <span className="text-[9px] font-mono text-slate-400 uppercase">
                        {item.extension.replace('.', '')}
                      </span>
                    </div>
                  )}

                  <div className="min-w-0 flex-1 space-y-1">
                    <h3 className="text-sm font-bold text-white leading-snug line-clamp-2">
                      {item.title}
                    </h3>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono text-slate-300">
                      <span className="text-[#72FFF0] font-semibold">
                        {sys?.shortName ?? item.systemId}
                      </span>
                      <span>·</span>
                      <span>{item.sizeBytes > 0 ? formatBytes(item.sizeBytes) : 'Drive File'}</span>
                    </div>
                    {item.folderPath && (
                      <div className="text-[10px] font-mono text-slate-400 truncate">
                        /{item.folderPath}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-1 border-t border-white/10">
                  <button
                    type="button"
                    disabled={!runnable || isStreaming || isSaving}
                    onClick={() => void handlePlayRom(item)}
                    className="flex-1 min-h-[36px] retro-btn-gold inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg disabled:opacity-50"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    {isStreaming
                      ? 'Streaming...'
                      : localMatch
                        ? 'Play Saved'
                        : runnable
                          ? 'Play Online'
                          : 'Core Pending'}
                  </button>

                  {localMatch ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-950/70 border border-emerald-400/40 text-[11px] font-semibold text-emerald-200 shrink-0">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Saved
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={isStreaming || isSaving}
                      onClick={() => void handleSaveToLocalVault(item)}
                      title="Save a local copy into your browser Vault"
                      className="min-h-[36px] retro-btn-cobalt inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-bold text-[#72FFF0] rounded-lg disabled:opacity-50 shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {isSaving ? '...' : 'Save'}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Collapsible Non-ROM / BIOS / Other Files Explorer */}
      {otherFiles.length > 0 && (
        <div className="retro-panel rounded-xl overflow-hidden">
          <button
            type="button"
            onClick={() => setShowOtherFiles((v) => !v)}
            className="w-full px-4 py-3 flex items-center justify-between text-xs font-bold text-slate-200 hover:text-white"
          >
            <span className="inline-flex items-center gap-2">
              {showOtherFiles ? (
                <ChevronDown className="w-4 h-4 text-[#72FFF0]" />
              ) : (
                <ChevronRight className="w-4 h-4 text-[#72FFF0]" />
              )}
              Other Files in Folder ({otherFiles.length})
            </span>
            <span className="font-mono text-[11px] text-slate-400">
              Artwork, BIOS, docs
            </span>
          </button>

          {showOtherFiles && (
            <div className="border-t border-white/10 divide-y divide-white/[0.06] max-h-64 overflow-y-auto">
              {otherFiles.map((file) => (
                <div
                  key={file.id}
                  className="px-4 py-2 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="text-slate-100 truncate font-medium">
                      {file.name}
                    </div>
                    {file.folderPath && (
                      <div className="text-[10px] font-mono text-slate-400 truncate">
                        /{file.folderPath}
                      </div>
                    )}
                  </div>
                  <span className="text-[11px] font-mono text-slate-400 shrink-0">
                    {file.sizeBytes > 0 ? formatBytes(file.sizeBytes) : '—'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
