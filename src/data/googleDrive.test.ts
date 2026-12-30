import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_GOOGLE_DRIVE_FOLDER_ID,
  indexDriveTreeToRomCatalog,
  parseGoogleDriveFolderInput,
  resolveDriveRomSystem,
} from './googleDrive.ts';
import { SystemId } from '../domain/game.ts';

test('parseGoogleDriveFolderInput extracts folder IDs from Drive URLs and raw IDs', () => {
  assert.equal(
    parseGoogleDriveFolderInput(
      'https://drive.google.com/drive/folders/1p6JcFNv2-pX__M1SDDxVmhzfnXRI4bkJ?usp=drive_link',
    ),
    DEFAULT_GOOGLE_DRIVE_FOLDER_ID,
  );
  assert.equal(
    parseGoogleDriveFolderInput(
      'https://drive.google.com/drive/u/0/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz?usp=sharing',
    ),
    '1AbCdEfGhIjKlMnOpQrStUvWxYz',
  );
  assert.equal(
    parseGoogleDriveFolderInput(
      'https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz',
    ),
    '1AbCdEfGhIjKlMnOpQrStUvWxYz',
  );
  assert.equal(
    parseGoogleDriveFolderInput(DEFAULT_GOOGLE_DRIVE_FOLDER_ID),
    DEFAULT_GOOGLE_DRIVE_FOLDER_ID,
  );
  assert.equal(parseGoogleDriveFolderInput('not a valid link'), null);
});

test('resolveDriveRomSystem maps console extensions, folder aliases, and excludes BIOS/docs', () => {
  assert.equal(resolveDriveRomSystem('SuperDemo.sfc', 'SNES'), SystemId.SNES);
  assert.equal(resolveDriveRomSystem('MarioWorld.zip', 'roms/snes'), SystemId.SNES);
  assert.equal(resolveDriveRomSystem('sf2.zip', 'cps1'), SystemId.CPS1);
  assert.equal(resolveDriveRomSystem('sonic.md', 'MegaDrive'), SystemId.GENESIS);
  assert.equal(resolveDriveRomSystem('metal_slug.zip', 'fbneo'), SystemId.FBNEO);
  assert.equal(resolveDriveRomSystem('robby.zip', ''), SystemId.ARCADE);
  assert.equal(resolveDriveRomSystem('neogeo.zip', 'fbneo'), null);
  assert.equal(resolveDriveRomSystem('SCPH1001.bin', 'psx'), null);
  assert.equal(resolveDriveRomSystem('README.txt', 'SNES'), null);
});

test('indexDriveTreeToRomCatalog pairs cover artwork, skips non-ROM files, and deduplicates IDs', () => {
  const { romItems, otherFiles } = indexDriveTreeToRomCatalog([
    {
      id: 'file-1',
      name: 'Chrono_Homebrew (USA).sfc',
      mimeType: 'application/octet-stream',
      sizeBytes: 524288,
      folderPath: 'SNES',
    },
    {
      id: 'file-1',
      name: 'Chrono_Homebrew (USA).sfc',
      mimeType: 'application/octet-stream',
      sizeBytes: 524288,
      folderPath: 'SNES',
    },
    {
      id: 'art-1',
      name: 'Chrono_Homebrew.png',
      mimeType: 'image/png',
      sizeBytes: 12000,
      folderPath: 'SNES',
      thumbnailLink: 'https://lh3.googleusercontent.com/demo-thumb',
    },
    {
      id: 'file-2',
      name: 'MicroMages.nes',
      mimeType: 'application/octet-stream',
      sizeBytes: 40976,
      folderPath: 'NES',
    },
    {
      id: 'doc-1',
      name: 'readme.md',
      mimeType: 'text/markdown',
      sizeBytes: 512,
      folderPath: '',
    },
  ]);

  assert.equal(romItems.length, 2);
  assert.equal(romItems[0].title, 'Chrono Homebrew');
  assert.equal(romItems[0].systemId, SystemId.SNES);
  assert.equal(
    romItems[0].thumbnailLink,
    'https://lh3.googleusercontent.com/demo-thumb',
  );
  assert.equal(romItems[1].title, 'MicroMages');
  assert.equal(romItems[1].systemId, SystemId.NES);
  assert.equal(otherFiles.length, 2);
});
