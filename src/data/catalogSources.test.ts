import test from 'node:test';
import assert from 'node:assert/strict';
import { SystemId } from '../domain/game';
import {
  cleanCatalogFileTitle,
  mergeAndDeduplicateCatalogItems,
  parseRetroBrewsFileList,
  RETROBREWS_BY_REPO,
  summarizePullState,
  UnifiedCatalogItem,
} from './catalogSources';

test('cleanCatalogFileTitle strips extensions and formats lowercase slugs', () => {
  assert.equal(cleanCatalogFileTitle('alter_ego.nes'), 'Alter Ego');
  assert.equal(cleanCatalogFileTitle('BladeBuster.nes'), 'BladeBuster');
  assert.equal(cleanCatalogFileTitle('gunman-clive.zip'), 'Gunman Clive');
});

test('parseRetroBrewsFileList pairs artwork, routes .gb/.gg extensions, and skips docs', () => {
  const gbcSource = RETROBREWS_BY_REPO.get('gbc-games')!;
  const result = parseRetroBrewsFileList(gbcSource, [
    { name: 'dangan_gb.gb', size: 32768 },
    { name: 'dangan_gb.png', size: 4096 },
    { name: 'dangan_gb.txt', size: 256 },
    { name: 'color_quest.gbc', size: 65536 },
    { name: 'color_quest.png', size: 5120 },
    { name: 'README.md', size: 512 },
  ]);

  assert.equal(result.items.length, 2);
  const gb = result.items.find((i) => i.fileName === 'dangan_gb.gb');
  const gbc = result.items.find((i) => i.fileName === 'color_quest.gbc');
  assert.ok(gb);
  assert.ok(gbc);
  assert.equal(gb.systemId, SystemId.GB);
  assert.equal(gb.artworkPath, 'retrobrews/gbc-games/dangan_gb.png');
  assert.equal(gbc.systemId, SystemId.GBC);
  assert.equal(gbc.artworkPath, 'retrobrews/gbc-games/color_quest.png');
  assert.ok(result.allowedPaths.includes('retrobrews/gbc-games/dangan_gb.gb'));
  assert.ok(result.allowedPaths.includes('retrobrews/gbc-games/dangan_gb.png'));
});

test('mergeAndDeduplicateCatalogItems preserves priority order and deduplicates per system', () => {
  const emudeck: UnifiedCatalogItem[] = [
    {
      id: 'nes/Alter Ego.zip',
      title: 'Alter Ego',
      fileName: 'Alter Ego.zip',
      folder: 'nes',
      folderLabel: 'NES',
      systemId: SystemId.NES,
      sizeBytes: 20000,
      romPath: 'nes/Alter Ego.zip',
      artworkPath: 'downloaded_media/nes/miximages/Alter Ego.png',
      screenshotPath: null,
      sourceGroup: 'emudeck',
    },
  ];

  const retrobrews: UnifiedCatalogItem[] = [
    {
      id: 'retrobrews/nes-games/alter_ego.nes',
      title: 'Alter Ego',
      fileName: 'alter_ego.nes',
      folder: 'nes',
      folderLabel: 'NES',
      systemId: SystemId.NES,
      sizeBytes: 24592,
      romPath: 'retrobrews/nes-games/alter_ego.nes',
      artworkPath: 'retrobrews/nes-games/alter_ego.png',
      screenshotPath: null,
      sourceGroup: 'retrobrews',
    },
    {
      id: 'retrobrews/nes-games/blade_buster.nes',
      title: 'Blade Buster',
      fileName: 'blade_buster.nes',
      folder: 'nes',
      folderLabel: 'NES',
      systemId: SystemId.NES,
      sizeBytes: 65536,
      romPath: 'retrobrews/nes-games/blade_buster.nes',
      artworkPath: null,
      screenshotPath: null,
      sourceGroup: 'retrobrews',
    },
  ];

  const merged = mergeAndDeduplicateCatalogItems([emudeck, retrobrews]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].title, 'Alter Ego');
  assert.equal(merged[0].sourceGroup, 'emudeck');
  assert.equal(merged[1].title, 'Blade Buster');
  assert.equal(merged[1].sourceGroup, 'retrobrews');
});

test('summarizePullState calculates ready cores, system count, and source breakdown', () => {
  const summary = summarizePullState(
    [
      { slug: 'snes9x', cached: true, jsBytes: 1000, wasmBytes: 2000, totalBytes: 3000 },
      { slug: 'mgba', cached: false, jsBytes: 0, wasmBytes: 0, totalBytes: 0 },
    ],
    [
      {
        id: '1',
        title: 'Game A',
        fileName: 'a.sfc',
        folder: 'snes',
        folderLabel: 'SNES',
        systemId: SystemId.SNES,
        sizeBytes: 100,
        romPath: 'snes/a.sfc',
        artworkPath: null,
        screenshotPath: null,
        sourceGroup: 'emudeck',
      },
      {
        id: '2',
        title: 'Game B',
        fileName: 'b.pce',
        folder: 'pcengine',
        folderLabel: 'PC Engine',
        systemId: SystemId.PCENGINE,
        sizeBytes: 100,
        romPath: 'pdroms/pcengine/b',
        artworkPath: null,
        screenshotPath: null,
        sourceGroup: 'pdroms',
      },
    ],
  );

  assert.equal(summary.totalCores, 2);
  assert.equal(summary.cachedCores, 1);
  assert.equal(summary.allCoresReady, false);
  assert.equal(summary.totalRoms, 2);
  assert.equal(summary.systemCount, 2);
  assert.equal(summary.bySource.emudeck, 1);
  assert.equal(summary.bySource.pdroms, 1);
});
