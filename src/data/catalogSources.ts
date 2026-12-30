import type { SystemId } from '../domain/game.ts';

export type CatalogSourceGroup = 'emudeck' | 'retrobrews' | 'mamedev' | 'pdroms';

export interface UnifiedCatalogItem {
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
  license?: string;
  sourceAttribution?: string;
  sourceGroup?: CatalogSourceGroup;
  pdromsUrl?: string;
}

export interface RetroBrewsSourceDef {
  repo: string;
  folder: string;
  folderLabel: string;
  systemId: SystemId;
  extensions: string[];
}

export const RETROBREWS_SOURCES: ReadonlyArray<RetroBrewsSourceDef> = [
  {
    repo: 'nes-games',
    folder: 'nes',
    folderLabel: 'NES',
    systemId: 'NES' as SystemId,
    extensions: ['.nes'],
  },
  {
    repo: 'snes-games',
    folder: 'snes',
    folderLabel: 'SNES',
    systemId: 'SNES' as SystemId,
    extensions: ['.sfc', '.smc'],
  },
  {
    repo: 'gbc-games',
    folder: 'gbc',
    folderLabel: 'GBC',
    systemId: 'GBC' as SystemId,
    extensions: ['.gbc', '.gb'],
  },
  {
    repo: 'sms-games',
    folder: 'mastersystem',
    folderLabel: 'Master System',
    systemId: 'GENESIS' as SystemId,
    extensions: ['.sms', '.gg'],
  },
  {
    repo: 'gba-games',
    folder: 'gba',
    folderLabel: 'GBA',
    systemId: 'GBA' as SystemId,
    extensions: ['.gba'],
  },
  {
    repo: 'md-games',
    folder: 'genesis',
    folderLabel: 'Genesis',
    systemId: 'GENESIS' as SystemId,
    extensions: ['.bin', '.smd', '.gen'],
  },
];

export const RETROBREWS_BY_REPO = new Map<string, RetroBrewsSourceDef>(
  RETROBREWS_SOURCES.map((s) => [s.repo, s]),
);

export function normalizeCatalogTitleKey(raw: string): string {
  return raw
    .replace(
      /\.(zip|png|jpg|jpeg|webp|nes|sfc|smc|sms|gg|md|gen|smd|gb|gbc|gba|lnx|ngp|ngc|pce|sgx|bin|iso|pbp|cue)$/i,
      '',
    )
    .replace(/\.(nes|sfc|smc|sms|gg|md|gen|smd|gb|gbc|gba|bin)$/i, '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

export function cleanCatalogFileTitle(fileName: string): string {
  const stem = fileName
    .replace(/\.zip$/i, '')
    .replace(
      /\.(nes|sms|gg|sfc|smc|md|gen|smd|bin|gb|gbc|gba|lnx|ngp|ngc|pce|sgx)$/i,
      '',
    )
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!stem) return fileName;

  // Title-case all-lowercase stems (common in retrobrews slugs like "alter ego")
  if (stem === stem.toLowerCase()) {
    return stem.replace(/\b([a-z])/g, (m) => m.toUpperCase());
  }
  return stem;
}

export interface JsDelivrFileEntry {
  name: string;
  size?: number;
}

export function parseRetroBrewsFileList(
  source: RetroBrewsSourceDef,
  files: JsDelivrFileEntry[],
): { items: UnifiedCatalogItem[]; allowedPaths: string[] } {
  const allowedPaths: string[] = [];
  const artByStem = new Map<string, string>();

  for (const file of files) {
    const name = file.name.replace(/^\/+/, '');
    if (!name || name.includes('/')) continue;
    if (/\.(png|jpg|jpeg)$/i.test(name)) {
      const stem = normalizeCatalogTitleKey(name);
      const artPath = `retrobrews/${source.repo}/${name}`;
      if (stem && !artByStem.has(stem)) {
        artByStem.set(stem, artPath);
        allowedPaths.push(artPath);
      }
    }
  }

  const items: UnifiedCatalogItem[] = [];
  const seen = new Set<string>();

  for (const file of files) {
    const name = file.name.replace(/^\/+/, '');
    if (!name || name.includes('/')) continue;
    const lower = name.toLowerCase();
    const matchedExt = source.extensions.find((ext) => lower.endsWith(ext));
    if (!matchedExt) continue;

    // Route .gb files in gbc-games to GB and .gg files in sms-games to GAMEGEAR
    let systemId = source.systemId;
    let folder = source.folder;
    let folderLabel = source.folderLabel;
    if (matchedExt === '.gb') {
      systemId = 'GB' as SystemId;
      folder = 'gb';
      folderLabel = 'Game Boy';
    } else if (matchedExt === '.gg') {
      systemId = 'GAMEGEAR' as SystemId;
      folder = 'gamegear';
      folderLabel = 'Game Gear';
    }

    const stem = normalizeCatalogTitleKey(name);
    const dedupKey = `${systemId}:${stem}`;
    if (!stem || seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const romPath = `retrobrews/${source.repo}/${name}`;
    const artworkPath = artByStem.get(stem) ?? null;
    allowedPaths.push(romPath);

    items.push({
      id: romPath,
      title: cleanCatalogFileTitle(name),
      fileName: name,
      folder,
      folderLabel,
      systemId,
      sizeBytes: typeof file.size === 'number' ? file.size : 0,
      romPath,
      artworkPath,
      screenshotPath: artworkPath,
      license: 'Freeware / Open-Source Homebrew',
      sourceAttribution: `retrobrews/${source.repo} (Online)`,
      sourceGroup: 'retrobrews',
    });
  }

  return { items, allowedPaths };
}

export function mergeAndDeduplicateCatalogItems(
  lists: ReadonlyArray<ReadonlyArray<UnifiedCatalogItem>>,
): UnifiedCatalogItem[] {
  const merged: UnifiedCatalogItem[] = [];
  const seen = new Set<string>();

  for (const list of lists) {
    for (const item of list) {
      const key = `${item.systemId}:${normalizeCatalogTitleKey(item.title || item.fileName)}`;
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
    }
  }

  merged.sort((a, b) => a.title.localeCompare(b.title));
  return merged;
}

export interface CoreStatusItem {
  slug: string;
  cached: boolean;
  jsBytes: number;
  wasmBytes: number;
  totalBytes: number;
}

export interface PullSummary {
  totalCores: number;
  cachedCores: number;
  allCoresReady: boolean;
  totalRoms: number;
  systemCount: number;
  bySource: Record<CatalogSourceGroup, number>;
}

export function summarizePullState(
  cores: ReadonlyArray<CoreStatusItem>,
  items: ReadonlyArray<UnifiedCatalogItem>,
): PullSummary {
  const cachedCores = cores.filter((c) => c.cached).length;
  const systems = new Set<SystemId>();
  const bySource: Record<CatalogSourceGroup, number> = {
    emudeck: 0,
    retrobrews: 0,
    mamedev: 0,
    pdroms: 0,
  };

  for (const item of items) {
    systems.add(item.systemId);
    const group = item.sourceGroup ?? 'emudeck';
    bySource[group] = (bySource[group] ?? 0) + 1;
  }

  return {
    totalCores: cores.length,
    cachedCores,
    allCoresReady: cores.length > 0 && cachedCores === cores.length,
    totalRoms: items.length,
    systemCount: systems.size,
    bySource,
  };
}
