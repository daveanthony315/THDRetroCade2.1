import express from 'express';
import { unzipSync } from 'fflate';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  mergeAndDeduplicateCatalogItems,
  parseRetroBrewsFileList,
  RETROBREWS_BY_REPO,
  RETROBREWS_SOURCES,
  summarizePullState,
} from './src/data/catalogSources.ts';
import type {
  CoreStatusItem,
  JsDelivrFileEntry,
  UnifiedCatalogItem,
} from './src/data/catalogSources.ts';
import type { SystemId } from './src/domain/game.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Keep on-demand WASM core cache strictly in OS temp storage so the project workspace stays lightweight
const CORES_CACHE_ROOT = path.join(os.tmpdir(), 'thdr-retrocade-cores');

const ALLOWED_WASM_CORES = new Set<string>([
  'fceumm',
  'snes9x',
  'genesis_plus_gx',
  'gambatte',
  'mgba',
  'handy',
  'mednafen_ngp',
  'mednafen_pce_fast',
  'fbalpha2012_cps1',
  'fbalpha2012_cps2',
  'fbneo',
  'mame2003_plus',
  'pcsx_rearmed',
]);

const ALLOWED_WASM_CORE_LIST = Array.from(ALLOWED_WASM_CORES);

// Verified freeware public-domain arcade titles hosted on mamedev.org (streamed online on demand)
const MAMEDEV_FREEWARE_ROMS: ReadonlyArray<{
  slug: string;
  title: string;
  url: string;
  sizeBytes: number;
}> = [
  { slug: 'robby', title: 'Robby Roto', url: 'https://www.mamedev.org/roms/robby/robby.zip', sizeBytes: 24576 },
  { slug: 'gridlee', title: 'Gridlee', url: 'https://www.mamedev.org/roms/gridlee/gridlee.zip', sizeBytes: 32768 },
  { slug: 'polyplay', title: 'Poly-Play', url: 'https://www.mamedev.org/roms/polyplay/polyplay.zip', sizeBytes: 24576 },
  { slug: 'carpolo', title: 'Car Polo', url: 'https://www.mamedev.org/roms/carpolo/carpolo.zip', sizeBytes: 8192 },
  { slug: 'crash', title: 'Crash', url: 'https://www.mamedev.org/roms/crash/crash.zip', sizeBytes: 8192 },
  { slug: 'ripcord', title: 'Rip Cord', url: 'https://www.mamedev.org/roms/ripcord/ripcord.zip', sizeBytes: 8192 },
  { slug: 'fireone', title: 'Fire One', url: 'https://www.mamedev.org/roms/fireone/fireone.zip', sizeBytes: 12288 },
  { slug: 'starfire', title: 'Star Fire', url: 'https://www.mamedev.org/roms/starfire/starfire.zip', sizeBytes: 16384 },
  { slug: 'sidetrac', title: 'Side Trak', url: 'https://www.mamedev.org/roms/sidetrac/sidetrac.zip', sizeBytes: 8192 },
  { slug: 'spectar', title: 'Spectar', url: 'https://www.mamedev.org/roms/spectar/spectar.zip', sizeBytes: 12288 },
  { slug: 'targ', title: 'Targ', url: 'https://www.mamedev.org/roms/targ/targ.zip', sizeBytes: 8192 },
  { slug: 'teetert', title: 'Teeter Torture', url: 'https://www.mamedev.org/roms/teetert/teetert.zip', sizeBytes: 8192 },
  { slug: 'fax', title: 'FAX', url: 'https://www.mamedev.org/roms/fax/fax.zip', sizeBytes: 32768 },
];

const MAMEDEV_URL_BY_PATH = new Map<string, { url: string; fileName: string }>(
  MAMEDEV_FREEWARE_ROMS.map((r) => [
    `mame/${r.slug}.zip`,
    { url: r.url, fileName: `${r.slug}.zip` },
  ]),
);

// Deduplicate parallel .js + .wasm requests for the same core so atomic writes never collide
const inFlightCoreDownloads = new Map<string, Promise<void>>();

const PORT = Number(process.env.PORT || 3000);
const BROWSER_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024; // 25 MB cap

// Explicit allowlist of empirically verified live public-domain homebrew RSS feeds on pdroms.de
const PDROMS_FEEDS: Record<
  string,
  { slug: string; label: string; systemId: SystemId; folder: string }
> = {
  SNES: {
    slug: 'super-nintendo-snes-super-famicom',
    label: 'Super Nintendo (SNES)',
    systemId: 'SNES' as SystemId,
    folder: 'snes',
  },
  NES: {
    slug: 'nintendo-entertainment-system-nes-famicom',
    label: 'NES / Famicom',
    systemId: 'NES' as SystemId,
    folder: 'nes',
  },
  GENESIS: {
    slug: 'sega-genesis-megadrive',
    label: 'Sega Genesis / Mega Drive',
    systemId: 'GENESIS' as SystemId,
    folder: 'genesis',
  },
  GB: {
    slug: 'nintendo-game-boy-gb-gbc',
    label: 'Game Boy',
    systemId: 'GB' as SystemId,
    folder: 'gb',
  },
  GBC: {
    slug: 'nintendo-game-boy-gb-gbc',
    label: 'Game Boy Color',
    systemId: 'GBC' as SystemId,
    folder: 'gbc',
  },
  GAMEBOY: {
    slug: 'nintendo-game-boy-gb-gbc',
    label: 'Game Boy / Color',
    systemId: 'GB' as SystemId,
    folder: 'gb',
  },
  GBA: {
    slug: 'nintendo-game-boy-advance-gba',
    label: 'Game Boy Advance',
    systemId: 'GBA' as SystemId,
    folder: 'gba',
  },
  GAMEGEAR: {
    slug: 'sega-game-gear',
    label: 'Sega Game Gear',
    systemId: 'GAMEGEAR' as SystemId,
    folder: 'gamegear',
  },
  PLAYSTATION: {
    slug: 'sony-playstation-ps1',
    label: 'Sony PlayStation',
    systemId: 'PLAYSTATION' as SystemId,
    folder: 'playstation',
  },
  ATARILYNX: {
    slug: 'atari-lynx',
    label: 'Atari Lynx',
    systemId: 'ATARILYNX' as SystemId,
    folder: 'atarilynx',
  },
  NGPC: {
    slug: 'snk-neo-geo-pocket-ngp-ngpc',
    label: 'Neo Geo Pocket Color',
    systemId: 'NGPC' as SystemId,
    folder: 'ngpc',
  },
  PCENGINE: {
    slug: 'nec-turbografx-16-pc-engine',
    label: 'PC Engine / TurboGrafx-16',
    systemId: 'PCENGINE' as SystemId,
    folder: 'pcengine',
  },
  ARCADE: {
    slug: 'arcade',
    label: 'Arcade',
    systemId: 'ARCADE' as SystemId,
    folder: 'arcade',
  },
};

const PDROMS_PLATFORM_PATTERNS: Record<string, RegExp> = {
  SNES: /\b(super nintendo|snes|super famicom)\b/i,
  NES: /\b(nintendo entertainment system|nes|famicom)\b/i,
  GENESIS: /\b(mega drive|genesis|megadrive|master system|sms)\b/i,
  GB: /\b(game ?boy|gb|gbc)\b/i,
  GBC: /\b(game ?boy|gb|gbc)\b/i,
  GBA: /\b(game ?boy advance|gba)\b/i,
  GAMEGEAR: /\b(game ?gear|gg)\b/i,
  PLAYSTATION: /\b(playstation|psx|ps1)\b/i,
  ATARILYNX: /\b(atari lynx|lynx)\b/i,
  NGPC: /\b(neo ?geo pocket|ngp|ngpc)\b/i,
  PCENGINE: /\b(pc ?engine|turbografx|tg-?16|pce)\b/i,
  ARCADE: /\b(arcade|mame|neo ?geo)\b/i,
};

const PDROMS_CATALOG_SYSTEMS: ReadonlyArray<string> = [
  'ATARILYNX',
  'NGPC',
  'PCENGINE',
  'PLAYSTATION',
  'ARCADE',
];

function decodeXmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#039;|&#39;/g, "'")
    .replace(/&#8217;/g, "'")
    .replace(/&#8220;|&#8221;/g, '"')
    .replace(/&#8211;|&#8212;/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTag(block: string, tagName: string): string {
  const regex = new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const match = block.match(regex);
  return match ? decodeXmlEntities(match[1]) : '';
}

function isAllowedPdromsItemUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.hostname !== 'pdroms.de') return null;
    if (parsed.username || parsed.password || parsed.port) return null;
    if (!parsed.pathname.startsWith('/files/')) return null;
    return parsed;
  } catch {
    return null;
  }
}

function isAllowedPdromsDownloadUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.hostname !== 'pdroms.de') return null;
    if (parsed.username || parsed.password || parsed.port) return null;
    if (!parsed.searchParams.has('__df')) return null;
    return parsed;
  } catch {
    return null;
  }
}

function sanitizeFilename(raw: string, fallback: string): string {
  const cleaned = raw
    .replace(/^["']|["']$/g, '')
    .replace(/[/\\?%*:|"<>]/g, '_')
    .replace(/\.\.+/g, '.')
    .trim();
  if (!cleaned || cleaned.length > 180) return fallback;
  return cleaned;
}

function parseRssItems(xml: string) {
  const items: Array<{
    title: string;
    link: string;
    description: string;
    pubDate: string;
  }> = [];

  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemRegex.exec(xml)) !== null) {
    const block = match[1];
    const title = extractTag(block, 'title');
    const link = extractTag(block, 'link');
    const description = extractTag(block, 'description');
    const pubDate = extractTag(block, 'pubDate');

    const safeLink = isAllowedPdromsItemUrl(link);
    if (!title || !safeLink) continue;

    items.push({
      title,
      link: safeLink.toString(),
      description,
      pubDate,
    });
  }

  return items;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  const ALLOWED_ORIGINS = new Set<string>([
    'https://localhost',
    'http://localhost',
    'capacitor://localhost',
    'http://localhost:3000',
    'http://127.0.0.1:3000',
  ]);
  if (process.env.APP_URL) {
    try {
      ALLOWED_ORIGINS.add(new URL(process.env.APP_URL).origin);
    } catch {
      // Ignore malformed APP_URL
    }
  }

  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && ALLOWED_ORIGINS.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader(
        'Access-Control-Expose-Headers',
        'X-PDRoms-Filename, X-Homebrew-Filename',
      );
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  function getCoreCacheStatus(slug: string): CoreStatusItem {
    const jsPath = path.resolve(CORES_CACHE_ROOT, `${slug}_libretro.js`);
    const wasmPath = path.resolve(CORES_CACHE_ROOT, `${slug}_libretro.wasm`);
    let jsBytes = 0;
    let wasmBytes = 0;

    if (
      jsPath.startsWith(CORES_CACHE_ROOT + path.sep) &&
      fs.existsSync(jsPath)
    ) {
      try {
        jsBytes = fs.statSync(jsPath).size;
      } catch {
        jsBytes = 0;
      }
    }
    if (
      wasmPath.startsWith(CORES_CACHE_ROOT + path.sep) &&
      fs.existsSync(wasmPath)
    ) {
      try {
        wasmBytes = fs.statSync(wasmPath).size;
      } catch {
        wasmBytes = 0;
      }
    }

    return {
      slug,
      cached: jsBytes > 0 && wasmBytes > 0,
      jsBytes,
      wasmBytes,
      totalBytes: jsBytes + wasmBytes,
    };
  }

  function getAllCoresStatus() {
    const cores = ALLOWED_WASM_CORE_LIST.map((slug) => getCoreCacheStatus(slug));
    const cachedCount = cores.filter((c) => c.cached).length;
    const totalBytes = cores.reduce((sum, c) => sum + c.totalBytes, 0);
    return {
      total: cores.length,
      cachedCount,
      ready: cores.length > 0 && cachedCount === cores.length,
      totalBytes,
      cores,
    };
  }

  async function ensureCoreDownloaded(slug: string): Promise<CoreStatusItem> {
    if (!ALLOWED_WASM_CORES.has(slug)) {
      throw new Error('Unknown or unsupported WebAssembly core.');
    }

    const existing = getCoreCacheStatus(slug);
    if (existing.cached) {
      return existing;
    }

    let downloadPromise = inFlightCoreDownloads.get(slug);
    if (!downloadPromise) {
      downloadPromise = (async () => {
        try {
          fs.mkdirSync(CORES_CACHE_ROOT, { recursive: true });
          const zipUrl = `https://cdn.jsdelivr.net/gh/arianrhodsandlot/retroarch-emscripten-build@v1.22.2/retroarch/${slug}_libretro.zip`;
          const upstream = await fetch(zipUrl, {
            headers: { 'User-Agent': BROWSER_UA },
            signal: AbortSignal.timeout(45000),
          });
          if (upstream.ok) {
            const zipBytes = new Uint8Array(await upstream.arrayBuffer());
            const unpacked = unzipSync(zipBytes);
            for (const [entryName, data] of Object.entries(unpacked)) {
              const base = entryName.split('/').pop() || '';
              if (
                base === `${slug}_libretro.js` ||
                base === `${slug}_libretro.wasm`
              ) {
                const target = path.resolve(CORES_CACHE_ROOT, base);
                if (target.startsWith(CORES_CACHE_ROOT + path.sep)) {
                  const tmpPath = `${target}.tmp.${process.pid}.${Date.now()}`;
                  fs.writeFileSync(tmpPath, Buffer.from(data));
                  fs.renameSync(tmpPath, target);
                }
              }
            }
          }
        } catch {
          // Handled via status verification below
        } finally {
          inFlightCoreDownloads.delete(slug);
        }
      })();
      inFlightCoreDownloads.set(slug, downloadPromise);
    }

    await downloadPromise;
    return getCoreCacheStatus(slug);
  }

  async function pullAllWasmCores() {
    const beforeSet = new Set(
      ALLOWED_WASM_CORE_LIST.filter((slug) => getCoreCacheStatus(slug).cached),
    );
    const queue = [...ALLOWED_WASM_CORE_LIST];
    const concurrency = 4;

    const workers = Array.from({ length: concurrency }, async () => {
      while (queue.length > 0) {
        const slug = queue.shift();
        if (!slug) break;
        await ensureCoreDownloaded(slug).catch(() => null);
      }
    });
    await Promise.all(workers);

    const status = getAllCoresStatus();
    const pulledNow = status.cores
      .filter((c) => c.cached && !beforeSet.has(c.slug))
      .map((c) => c.slug);
    const failed = status.cores
      .filter((c) => !c.cached)
      .map((c) => c.slug);

    return {
      ok: failed.length === 0,
      ...status,
      pulledNow,
      failed,
    };
  }

  async function fetchPdromsFeedItems(feedKey: string) {
    const key = feedKey.toUpperCase();
    const feedDef = PDROMS_FEEDS[key];
    if (!feedDef) {
      throw new Error('Unsupported system feed key.');
    }

    const feedUrl = `https://pdroms.de/rss/files/${feedDef.slug}/`;
    const upstream = await fetch(feedUrl, {
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'application/rss+xml, application/xml, text/xml;q=0.9',
      },
      signal: AbortSignal.timeout(10000),
    });

    if (!upstream.ok) {
      throw new Error(`PDRoms feed returned status ${upstream.status}.`);
    }

    const xml = await upstream.text();
    const rawItems = parseRssItems(xml);

    const expectedPattern = PDROMS_PLATFORM_PATTERNS[feedDef.systemId];
    const seenTitles = new Set<string>();
    const items = rawItems.filter((item) => {
      // Match trailing platform tag even when nested parens exist, e.g. "(Nintendo Entertainment System (Famicom))"
      const parenMatch = item.title.match(
        /\(((?:[^()]|\([^()]*\))*)\)\s*$/,
      );
      if (
        parenMatch &&
        expectedPattern &&
        !expectedPattern.test(parenMatch[1])
      ) {
        return false;
      }
      const normKey = item.title
        .replace(/\s*\((?:[^()]|\([^()]*\))*\)\s*$/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '');
      if (!normKey || seenTitles.has(normKey)) return false;
      seenTitles.add(normKey);
      return true;
    });

    return { feedDef, feedKey: key, feedUrl, items };
  }

  // 0. Health & version check
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      app: 'CLASSIC ARCADE',
      mode: 'online',
      version: '0.1.0-beta.1',
      endpoints: [
        '/api/health',
        '/api/pdroms/feed',
        '/api/pdroms/download',
        '/api/homebrew/fetch-url',
        '/api/emudeck/catalog',
        '/api/emudeck/file',
        '/api/cores/status',
        '/api/cores/pull-all',
        '/api/cores/pull/:slug',
        '/api/cores/:fileName',
        '/api/sync/pull-all',
      ],
    });
  });

  // 0a. Emulator core cache inspection & bulk pull endpoints (strictly allowlisted)
  app.get('/api/cores/status', (_req, res) => {
    res.json(getAllCoresStatus());
  });

  app.post('/api/cores/pull-all', async (_req, res) => {
    const result = await pullAllWasmCores();
    res.status(result.ok ? 200 : 207).json(result);
  });

  app.post('/api/cores/pull/:slug', async (req, res) => {
    const slug = String(req.params.slug || '').trim();
    if (!ALLOWED_WASM_CORES.has(slug)) {
      res.status(404).json({ error: 'Unknown or unsupported WebAssembly core.' });
      return;
    }
    try {
      const core = await ensureCoreDownloaded(slug);
      if (!core.cached) {
        res.status(502).json({
          ok: false,
          core,
          error: `Unable to pull core ${slug} from CDN right now.`,
        });
        return;
      }
      res.json({ ok: true, core, status: getAllCoresStatus() });
    } catch {
      res.status(502).json({ error: `Unable to pull core ${slug} right now.` });
    }
  });

  // 0b. On-demand Libretro WebAssembly Core Streamer (strictly allowlisted, cached only in OS /tmp)
  app.get('/api/cores/:fileName', async (req, res) => {
    const fileName = String(req.params.fileName || '').trim();
    const match = fileName.match(/^([a-z0-9_]+)_libretro\.(js|wasm)$/);
    if (!match || !ALLOWED_WASM_CORES.has(match[1])) {
      res.status(404).json({ error: 'Unknown or unsupported WebAssembly core binary.' });
      return;
    }

    const slug = match[1];
    const ext = match[2];
    const absPath = path.resolve(CORES_CACHE_ROOT, fileName);
    if (!absPath.startsWith(CORES_CACHE_ROOT + path.sep)) {
      res.status(400).json({ error: 'Invalid core path.' });
      return;
    }

    if (!fs.existsSync(absPath)) {
      await ensureCoreDownloaded(slug).catch(() => null);
    }

    if (!fs.existsSync(absPath)) {
      res.status(502).json({
        error: `Unable to stream core binary ${fileName} from CDN right now.`,
      });
      return;
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Type',
      ext === 'wasm' ? 'application/wasm' : 'application/javascript; charset=utf-8',
    );
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(absPath);
  });

  // 1. Live PDRoms public-domain homebrew RSS feed proxy (strictly allowlisted)
  app.get('/api/pdroms/feed', async (req, res) => {
    const key = String(req.query.system || 'SNES').toUpperCase();
    if (!PDROMS_FEEDS[key]) {
      res.status(400).json({ error: 'Unsupported system feed key.' });
      return;
    }

    try {
      const { feedDef, feedKey, feedUrl, items } = await fetchPdromsFeedItems(key);
      res.json({
        feedKey,
        systemId: feedDef.systemId,
        label: feedDef.label,
        feedUrl,
        items,
      });
    } catch {
      res
        .status(502)
        .json({ error: 'Unable to reach pdroms.de RSS feed right now.' });
    }
  });

  // 2. Secure PDRoms homebrew archive resolver & online stream proxy
  app.get('/api/pdroms/download', async (req, res) => {
    const rawItemUrl = String(req.query.itemUrl || '');
    const verifiedItemUrl = isAllowedPdromsItemUrl(rawItemUrl);
    if (!verifiedItemUrl) {
      res.status(400).json({ error: 'Invalid PDRoms item URL.' });
      return;
    }

    try {
      const pageRes = await fetch(verifiedItemUrl.toString(), {
        headers: {
          'User-Agent': BROWSER_UA,
          Accept: 'text/html,application/xhtml+xml',
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(10000),
      });

      if (!pageRes.ok) {
        res
          .status(502)
          .json({ error: `Could not load PDRoms item page (${pageRes.status}).` });
        return;
      }

      const html = await pageRes.text();

      const jsonLdMatch = html.match(
        /"downloadUrl"\s*:\s*"(https:\/\/pdroms\.de\/\?__df=[A-Za-z0-9_-]+)"/,
      );
      const anchorMatch = html.match(
        /href="(https:\/\/pdroms\.de\/\?__df=[A-Za-z0-9_-]+)"/,
      );
      const rawDownloadUrl = jsonLdMatch?.[1] || anchorMatch?.[1] || '';
      const verifiedDownloadUrl = isAllowedPdromsDownloadUrl(rawDownloadUrl);

      if (!verifiedDownloadUrl) {
        res.status(404).json({
          error:
            'No direct homebrew archive download link was found on this PDRoms page.',
        });
        return;
      }

      const fileRes = await fetch(verifiedDownloadUrl.toString(), {
        headers: {
          'User-Agent': BROWSER_UA,
          Referer: verifiedItemUrl.toString(),
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(20000),
      });

      if (!fileRes.ok) {
        res.status(502).json({
          error: `PDRoms file download returned status ${fileRes.status}.`,
        });
        return;
      }

      const declaredLength = Number(fileRes.headers.get('content-length') || 0);
      if (declaredLength > MAX_DOWNLOAD_BYTES) {
        res.status(413).json({
          error: 'Archive exceeds the 25 MB online streaming limit.',
        });
        return;
      }

      const arrayBuffer = await fileRes.arrayBuffer();
      if (arrayBuffer.byteLength > MAX_DOWNLOAD_BYTES) {
        res.status(413).json({
          error: 'Archive exceeds the 25 MB online streaming limit.',
        });
        return;
      }

      const disposition = fileRes.headers.get('content-disposition') || '';
      const fileMatch = disposition.match(/filename\*?=(?:UTF-8'')?([^;]+)/i);
      const slugFallback =
        verifiedItemUrl.pathname.split('/').filter(Boolean).pop() || 'homebrew';
      const safeName = sanitizeFilename(
        fileMatch ? decodeURIComponent(fileMatch[1].trim()) : `${slugFallback}.zip`,
        `${slugFallback}.zip`,
      );

      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('X-PDRoms-Filename', safeName);
      res.setHeader('Cache-Control', 'no-store');
      res.send(Buffer.from(arrayBuffer));
    } catch {
      res
        .status(502)
        .json({ error: 'Failed to retrieve homebrew archive from pdroms.de.' });
    }
  });

  // 3. Direct-URL public homebrew ROM streamer (strict HTTPS host allowlist + redirect check)
  const ALLOWED_DIRECT_HOSTS = new Set([
    'pdroms.de',
    'raw.githubusercontent.com',
    'github.com',
    'codeload.github.com',
    'objects.githubusercontent.com',
    'release-assets.githubusercontent.com',
    'hh.gbdev.io',
    'mamedev.org',
    'www.mamedev.org',
  ]);

  const parseAllowedDirectUrl = (raw: string): URL | null => {
    try {
      const u = new URL(raw.trim());
      if (u.protocol !== 'https:') return null;
      if (u.username || u.password || u.port) return null;
      const host = u.hostname.toLowerCase();
      if (!ALLOWED_DIRECT_HOSTS.has(host)) return null;
      return u;
    } catch {
      return null;
    }
  };

  app.get('/api/homebrew/fetch-url', async (req, res) => {
    const rawUrl = String(req.query.url || '');
    let currentUrl = parseAllowedDirectUrl(rawUrl);
    if (!currentUrl) {
      res.status(400).json({
        error:
          'Only HTTPS URLs from supported homebrew hosts (pdroms.de, github.com, raw.githubusercontent.com, codeload.github.com, hh.gbdev.io, mamedev.org) are permitted.',
      });
      return;
    }

    try {
      let fileRes: Response | null = null;
      for (let hop = 0; hop < 4; hop++) {
        const candidate = await fetch(currentUrl.toString(), {
          headers: { 'User-Agent': BROWSER_UA },
          redirect: 'manual',
          signal: AbortSignal.timeout(20000),
        });

        if (
          candidate.status >= 300 &&
          candidate.status < 400 &&
          candidate.headers.get('location')
        ) {
          const nextRaw = new URL(
            candidate.headers.get('location')!,
            currentUrl,
          ).toString();
          const nextAllowed = parseAllowedDirectUrl(nextRaw);
          if (!nextAllowed) {
            res.status(400).json({
              error: 'Redirect pointed to a host outside the homebrew allowlist.',
            });
            return;
          }
          currentUrl = nextAllowed;
          continue;
        }

        fileRes = candidate;
        break;
      }

      if (!fileRes || !fileRes.ok) {
        res.status(502).json({
          error: `Remote server returned status ${fileRes?.status ?? 'redirect error'}.`,
        });
        return;
      }

      const declaredLength = Number(fileRes.headers.get('content-length') || 0);
      if (declaredLength > MAX_DOWNLOAD_BYTES) {
        res.status(413).json({
          error: 'File exceeds the 25 MB online streaming limit.',
        });
        return;
      }

      const arrayBuffer = await fileRes.arrayBuffer();
      if (arrayBuffer.byteLength > MAX_DOWNLOAD_BYTES) {
        res.status(413).json({
          error: 'File exceeds the 25 MB online streaming limit.',
        });
        return;
      }

      const disposition = fileRes.headers.get('content-disposition') || '';
      const dispMatch = disposition.match(/filename\*?=(?:UTF-8'')?([^;]+)/i);
      const pathTail =
        currentUrl.pathname.split('/').filter(Boolean).pop() || 'homebrew.zip';
      const safeName = sanitizeFilename(
        dispMatch ? decodeURIComponent(dispMatch[1].trim()) : pathTail,
        'homebrew.zip',
      );

      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-PDRoms-Filename', safeName);
      res.setHeader('Cache-Control', 'no-store');
      res.send(Buffer.from(arrayBuffer));
    } catch {
      res.status(502).json({
        error: 'Unable to fetch the requested homebrew file.',
      });
    }
  });

  // 4. Online Public-Domain Homebrew Catalog (EmuDeck + RetroBrews + MAMEdev + PDRoms)
  const EMUDECK_FOLDERS: Record<
    string,
    { label: string; systemId: SystemId }
  > = {
    snes: { label: 'SNES', systemId: 'SNES' as SystemId },
    nes: { label: 'NES', systemId: 'NES' as SystemId },
    genesis: { label: 'Genesis', systemId: 'GENESIS' as SystemId },
    gb: { label: 'Game Boy', systemId: 'GB' as SystemId },
    gbc: { label: 'GBC', systemId: 'GBC' as SystemId },
    gba: { label: 'GBA', systemId: 'GBA' as SystemId },
    mastersystem: { label: 'Master System', systemId: 'GENESIS' as SystemId },
    gamegear: { label: 'Game Gear', systemId: 'GAMEGEAR' as SystemId },
    mame: { label: 'MAME Arcade', systemId: 'MAME' as SystemId },
  };

  const EMUDECK_CACHE_TTL_MS = 30 * 60 * 1000;
  let emuDeckCache: {
    fetchedAt: number;
    items: UnifiedCatalogItem[];
    allowedPaths: Set<string>;
    sourceRepo: string;
  } | null = null;

  const normalizeMediaKey = (raw: string): string =>
    raw
      .replace(/\.(zip|png|jpg|jpeg|nes|sfc|smc|sms|gg|md|gb|gbc|gba)$/i, '')
      .replace(/\.(nes|sfc|smc|sms|gg|md|gb|gbc|gba)$/i, '')
      .replace(/\([^)]*\)/g, ' ')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '');

  const cleanEmuDeckTitle = (fileName: string): string =>
    fileName
      .replace(/\.zip$/i, '')
      .replace(/\.(nes|sms|gg|sfc|smc|md|gb|gbc|gba)$/i, '')
      .replace(/[_]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  async function fetchGitHubTreeJsonItems(
    owner: string,
    repo: string,
    branch: string,
    subPath = '',
  ): Promise<Array<{ name: string; path: string; contentType: string }>> {
    const suffix = subPath ? `/${subPath}` : '';
    const url = `https://github.com/${owner}/${repo}/tree/${branch}${suffix}`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      payload?: {
        codeViewTreeRoute?: {
          tree?: {
            items?: Array<{ name: string; path: string; contentType: string }>;
          };
        };
      };
    };
    return json.payload?.codeViewTreeRoute?.tree?.items ?? [];
  }

  async function fetchEmuDeckSource(): Promise<{
    items: UnifiedCatalogItem[];
    allowedPaths: string[];
  }> {
    const items: UnifiedCatalogItem[] = [];
    const allowedPaths: string[] = [];

    const upstream = await fetch(
      'https://api.github.com/repos/EmuDeck/emudeck-homebrew/git/trees/main?recursive=1',
      {
        headers: {
          'User-Agent': BROWSER_UA,
          Accept: 'application/vnd.github+json',
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(12000),
      },
    ).catch(() => null);

    if (upstream && upstream.ok) {
      const json = (await upstream.json()) as {
        tree?: Array<{ path: string; type: string; size?: number }>;
      };
      const blobs = (json.tree || []).filter((t) => t.type === 'blob');

      const mediaByFolder = new Map<
        string,
        {
          miximages: Array<{ path: string; key: string }>;
          titlescreens: Array<{ path: string; key: string }>;
          screenshots: Array<{ path: string; key: string }>;
          folderFallback: string | null;
        }
      >();

      const ensureBucket = (folder: string) => {
        let b = mediaByFolder.get(folder);
        if (!b) {
          b = {
            miximages: [],
            titlescreens: [],
            screenshots: [],
            folderFallback: null,
          };
          mediaByFolder.set(folder, b);
        }
        return b;
      };

      for (const blob of blobs) {
        if (
          blob.path.startsWith('downloaded_media/') &&
          /\.(png|jpg|jpeg)$/i.test(blob.path)
        ) {
          const parts = blob.path.split('/');
          const folder = parts[1];
          const kind = parts[2];
          if (!EMUDECK_FOLDERS[folder]) continue;
          allowedPaths.push(blob.path);
          const bucket = ensureBucket(folder);
          const base = parts[parts.length - 1];
          if (
            parts.length === 4 &&
            kind === 'miximages' &&
            /^homebrew\.png$/i.test(base)
          ) {
            bucket.folderFallback = blob.path;
          } else if (parts.length >= 5) {
            const entry = { path: blob.path, key: normalizeMediaKey(base) };
            if (kind === 'miximages') bucket.miximages.push(entry);
            else if (kind === 'titlescreens') bucket.titlescreens.push(entry);
            else if (kind === 'screenshots') bucket.screenshots.push(entry);
          }
        }
      }

      const matchMedia = (
        list: Array<{ path: string; key: string }>,
        romKey: string,
      ): string | null => {
        if (!romKey || list.length === 0) return null;
        const exact = list.find((m) => m.key === romKey);
        if (exact) return exact.path;
        const prefix = list.find(
          (m) =>
            (m.key.length >= 4 && romKey.startsWith(m.key)) ||
            (romKey.length >= 4 && m.key.startsWith(romKey)),
        );
        return prefix ? prefix.path : null;
      };

      for (const blob of blobs) {
        const slashIdx = blob.path.indexOf('/');
        if (slashIdx <= 0) continue;
        const folder = blob.path.slice(0, slashIdx);
        const rest = blob.path.slice(slashIdx + 1);
        const folderDef = EMUDECK_FOLDERS[folder];
        if (
          !folderDef ||
          rest.includes('/') ||
          !rest.toLowerCase().endsWith('.zip')
        ) {
          continue;
        }
        allowedPaths.push(blob.path);

        const romKey = normalizeMediaKey(rest);
        const bucket = mediaByFolder.get(folder);
        const mix = bucket ? matchMedia(bucket.miximages, romKey) : null;
        const titleImg = bucket
          ? matchMedia(bucket.titlescreens, romKey)
          : null;
        const screenImg = bucket
          ? matchMedia(bucket.screenshots, romKey)
          : null;

        items.push({
          id: blob.path,
          title: cleanEmuDeckTitle(rest),
          fileName: rest,
          folder,
          folderLabel: folderDef.label,
          systemId: folderDef.systemId,
          sizeBytes: blob.size ?? 0,
          romPath: blob.path,
          artworkPath:
            mix || titleImg || screenImg || bucket?.folderFallback || null,
          screenshotPath: screenImg || titleImg || null,
          license: 'Public Domain / Open-Source Homebrew',
          sourceAttribution: 'EmuDeck/emudeck-homebrew (Online)',
          sourceGroup: 'emudeck',
        });
      }

      return { items, allowedPaths };
    }

    // Fallback when GitHub REST API is rate-limited: inspect each EmuDeck console folder directly via GitHub tree JSON
    const emuFolders = Object.keys(EMUDECK_FOLDERS).filter((f) => f !== 'mame');
    const folderResults = await Promise.allSettled(
      emuFolders.map(async (folder) => {
        const [romEntries, mediaEntries] = await Promise.all([
          fetchGitHubTreeJsonItems('EmuDeck', 'emudeck-homebrew', 'main', folder),
          fetchGitHubTreeJsonItems(
            'EmuDeck',
            'emudeck-homebrew',
            'main',
            `downloaded_media/${folder}/miximages/homebrew`,
          ).catch(() => []),
        ]);
        return { folder, romEntries, mediaEntries };
      }),
    );

    for (const r of folderResults) {
      if (r.status !== 'fulfilled') continue;
      const { folder, romEntries, mediaEntries } = r.value;
      const folderDef = EMUDECK_FOLDERS[folder];
      if (!folderDef) continue;

      const mediaList = mediaEntries
        .filter((e) => e.contentType === 'file' && /\.(png|jpg|jpeg)$/i.test(e.name))
        .map((e) => {
          allowedPaths.push(e.path);
          return { path: e.path, key: normalizeMediaKey(e.name) };
        });

      for (const entry of romEntries) {
        if (entry.contentType !== 'file' || !entry.name.toLowerCase().endsWith('.zip')) {
          continue;
        }
        allowedPaths.push(entry.path);
        const romKey = normalizeMediaKey(entry.name);
        const art =
          mediaList.find((m) => m.key === romKey)?.path ??
          mediaList.find(
            (m) =>
              (m.key.length >= 4 && romKey.startsWith(m.key)) ||
              (romKey.length >= 4 && m.key.startsWith(romKey)),
          )?.path ??
          null;
        items.push({
          id: entry.path,
          title: cleanEmuDeckTitle(entry.name),
          fileName: entry.name,
          folder,
          folderLabel: folderDef.label,
          systemId: folderDef.systemId,
          sizeBytes: 0,
          romPath: entry.path,
          artworkPath: art,
          screenshotPath: art,
          license: 'Public Domain / Open-Source Homebrew',
          sourceAttribution: 'EmuDeck/emudeck-homebrew (Online)',
          sourceGroup: 'emudeck',
        });
      }
    }

    return { items, allowedPaths };
  }

  async function fetchRetroBrewsSources(): Promise<{
    items: UnifiedCatalogItem[];
    allowedPaths: string[];
  }> {
    const results = await Promise.allSettled(
      RETROBREWS_SOURCES.map(async (src) => {
        const res = await fetch(
          `https://data.jsdelivr.com/v1/packages/gh/retrobrews/${src.repo}@master`,
          {
            headers: {
              'User-Agent': BROWSER_UA,
              Accept: 'application/json',
            },
            signal: AbortSignal.timeout(12000),
          },
        ).catch(() => null);

        if (res && res.ok) {
          const json = (await res.json()) as { files?: JsDelivrFileEntry[] };
          return parseRetroBrewsFileList(
            src,
            Array.isArray(json.files) ? json.files : [],
          );
        }

        // Fallback for repos exceeding jsDelivr's 50 MB package API cap (e.g., gba-games, md-games)
        const treeItems = await fetchGitHubTreeJsonItems(
          'retrobrews',
          src.repo,
          'master',
        );
        const files: JsDelivrFileEntry[] = treeItems
          .filter((t) => t.contentType === 'file')
          .map((t) => ({ name: t.name }));
        return parseRetroBrewsFileList(src, files);
      }),
    );

    const items: UnifiedCatalogItem[] = [];
    const allowedPaths: string[] = [];
    for (const r of results) {
      if (r.status === 'fulfilled') {
        items.push(...r.value.items);
        allowedPaths.push(...r.value.allowedPaths);
      }
    }
    return { items, allowedPaths };
  }

  async function fetchPdromsCatalogSources(): Promise<UnifiedCatalogItem[]> {
    const queue = [...PDROMS_CATALOG_SYSTEMS];
    const items: UnifiedCatalogItem[] = [];

    const workers = Array.from({ length: 2 }, async () => {
      while (queue.length > 0) {
        const feedKey = queue.shift();
        if (!feedKey) break;
        const result = await fetchPdromsFeedItems(feedKey).catch(() => null);
        if (!result) continue;
        const { feedDef, items: feedItems } = result;
        for (const pItem of feedItems) {
          const cleanTitle = pItem.title
            .replace(/\s*\((?:[^()]|\([^()]*\))*\)\s*$/g, '')
            .replace(/\s+/g, ' ')
            .trim();
          if (!cleanTitle) continue;
          const safeSlug = cleanTitle
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '_')
            .replace(/^_|_$/g, '');
          items.push({
            id: `pdroms/${feedDef.folder}/${safeSlug || 'title'}`,
            title: cleanTitle,
            fileName: `${safeSlug || 'homebrew'}.zip`,
            folder: feedDef.folder,
            folderLabel: feedDef.label,
            systemId: feedDef.systemId,
            sizeBytes: 0,
            romPath: `pdroms/${feedDef.folder}/${encodeURIComponent(pItem.link)}`,
            artworkPath: null,
            screenshotPath: null,
            license: 'Public Domain / Freeware Homebrew',
            sourceAttribution: 'pdroms.de (Online)',
            sourceGroup: 'pdroms',
            pdromsUrl: pItem.link,
          });
        }
      }
    });
    await Promise.all(workers);
    return items;
  }

  async function loadEmuDeckCatalog(forceRefresh = false) {
    if (
      !forceRefresh &&
      emuDeckCache &&
      Date.now() - emuDeckCache.fetchedAt < EMUDECK_CACHE_TTL_MS
    ) {
      return emuDeckCache;
    }

    const [emuRes, retroRes, pdromsRes] = await Promise.allSettled([
      fetchEmuDeckSource(),
      fetchRetroBrewsSources(),
      fetchPdromsCatalogSources(),
    ]);

    const allowedPaths = new Set<string>();
    const emuItems =
      emuRes.status === 'fulfilled' ? emuRes.value.items : [];
    if (emuRes.status === 'fulfilled') {
      for (const p of emuRes.value.allowedPaths) allowedPaths.add(p);
    }

    const retroItems =
      retroRes.status === 'fulfilled' ? retroRes.value.items : [];
    if (retroRes.status === 'fulfilled') {
      for (const p of retroRes.value.allowedPaths) allowedPaths.add(p);
    }

    const pdromsItems =
      pdromsRes.status === 'fulfilled' ? pdromsRes.value : [];

    // Verified MAMEdev freeware arcade titles (streamed on demand from mamedev.org)
    const mameItems: UnifiedCatalogItem[] = MAMEDEV_FREEWARE_ROMS.map((mame) => {
      const romPath = `mame/${mame.slug}.zip`;
      allowedPaths.add(romPath);
      return {
        id: romPath,
        title: mame.title,
        fileName: `${mame.slug}.zip`,
        folder: 'mame',
        folderLabel: 'MAME Arcade',
        systemId: 'MAME' as SystemId,
        sizeBytes: mame.sizeBytes,
        romPath,
        artworkPath: null,
        screenshotPath: null,
        license: 'MAMEdev Freeware (Non-Commercial)',
        sourceAttribution: 'mamedev.org/roms (Online)',
        sourceGroup: 'mamedev',
      };
    });

    const items = mergeAndDeduplicateCatalogItems([
      emuItems,
      retroItems,
      mameItems,
      pdromsItems,
    ]);

    if (items.length === 0) {
      if (emuDeckCache) return emuDeckCache;
      throw new Error('No online homebrew ROMs available right now.');
    }

    emuDeckCache = {
      fetchedAt: Date.now(),
      items,
      allowedPaths,
      sourceRepo: 'EmuDeck + RetroBrews + MAMEdev + PDRoms',
    };
    return emuDeckCache;
  }

  app.get('/api/emudeck/catalog', async (req, res) => {
    try {
      const refresh = req.query.refresh === '1';
      const data = await loadEmuDeckCatalog(refresh);
      const summary = summarizePullState(getAllCoresStatus().cores, data.items);
      res.json({
        repo: data.sourceRepo,
        archiveUrl: 'https://github.com/EmuDeck/emudeck-homebrew',
        count: data.items.length,
        systemCount: summary.systemCount,
        bySource: summary.bySource,
        items: data.items,
      });
    } catch {
      res.status(502).json({
        error: 'Unable to load the online Homebrew ROM catalog right now.',
      });
    }
  });

  // 5. Unified "Pull All ROMs & Emulators" sync endpoint
  app.post('/api/sync/pull-all', async (_req, res) => {
    try {
      const [catalogData, coresResult] = await Promise.all([
        loadEmuDeckCatalog(true),
        pullAllWasmCores(),
      ]);
      const summary = summarizePullState(coresResult.cores, catalogData.items);
      res.status(coresResult.ok ? 200 : 207).json({
        ok: coresResult.ok && catalogData.items.length > 0,
        summary,
        catalog: {
          repo: catalogData.sourceRepo,
          archiveUrl: 'https://github.com/EmuDeck/emudeck-homebrew',
          count: catalogData.items.length,
          systemCount: summary.systemCount,
          bySource: summary.bySource,
          items: catalogData.items,
        },
        cores: coresResult,
      });
    } catch {
      res.status(502).json({
        ok: false,
        error: 'Unable to pull online ROM catalogs and emulator cores right now.',
      });
    }
  });

  app.get('/api/emudeck/file', async (req, res) => {
    const rawPath = String(req.query.path || '').trim();
    if (
      !rawPath ||
      rawPath.length > 260 ||
      rawPath.startsWith('/') ||
      rawPath.includes('..') ||
      rawPath.includes('\\')
    ) {
      res.status(400).json({ error: 'Invalid Homebrew file path.' });
      return;
    }

    try {
      const mameEntry = MAMEDEV_URL_BY_PATH.get(rawPath);
      let rawUrl: string;
      let fallbackName: string;

      if (mameEntry) {
        rawUrl = mameEntry.url;
        fallbackName = mameEntry.fileName;
      } else {
        const catalog = await loadEmuDeckCatalog(false);
        if (!catalog.allowedPaths.has(rawPath)) {
          res.status(404).json({ error: 'File is not in the online catalog.' });
          return;
        }

        if (rawPath.startsWith('retrobrews/')) {
          const parts = rawPath.split('/');
          const repoName = parts[1] || '';
          const fileName = parts[2] || '';
          if (
            parts.length !== 3 ||
            !RETROBREWS_BY_REPO.has(repoName) ||
            !fileName
          ) {
            res.status(400).json({ error: 'Invalid RetroBrews catalog path.' });
            return;
          }
          rawUrl = `https://raw.githubusercontent.com/retrobrews/${repoName}/master/${encodeURIComponent(fileName)}`;
          fallbackName = fileName;
        } else {
          const encodedPath = rawPath
            .split('/')
            .map((seg) => encodeURIComponent(seg))
            .join('/');
          rawUrl = `https://raw.githubusercontent.com/EmuDeck/emudeck-homebrew/main/${encodedPath}`;
          fallbackName = rawPath.split('/').pop() || 'homebrew.zip';
        }
      }

      const fileRes = await fetch(rawUrl, {
        headers: { 'User-Agent': BROWSER_UA },
        redirect: 'manual',
        signal: AbortSignal.timeout(20000),
      });

      if (!fileRes.ok) {
        res
          .status(502)
          .json({ error: `Upstream ROM host returned status ${fileRes.status}.` });
        return;
      }

      const declaredLength = Number(fileRes.headers.get('content-length') || 0);
      if (declaredLength > MAX_DOWNLOAD_BYTES) {
        res.status(413).json({
          error: 'File exceeds the 25 MB online streaming limit.',
        });
        return;
      }

      const arrayBuffer = await fileRes.arrayBuffer();
      if (arrayBuffer.byteLength > MAX_DOWNLOAD_BYTES) {
        res.status(413).json({
          error: 'File exceeds the 25 MB online streaming limit.',
        });
        return;
      }

      const lower = rawPath.toLowerCase();
      const safeName = sanitizeFilename(fallbackName, 'homebrew.zip');

      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (lower.endsWith('.png')) {
        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Cache-Control', 'public, max-age=86400');
      } else if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) {
        res.setHeader('Content-Type', 'image/jpeg');
        res.setHeader('Cache-Control', 'public, max-age=86400');
      } else {
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('X-Homebrew-Filename', safeName);
        res.setHeader('Cache-Control', 'public, max-age=3600');
      }

      res.send(Buffer.from(arrayBuffer));
    } catch {
      res.status(502).json({
        error: 'Unable to stream file from online ROM host.',
      });
    }
  });

  const httpServer = http.createServer(app);

  const distPath = path.resolve(__dirname, 'dist');
  const runningUnderTsx = process.execArgv.some((arg) => arg.includes('tsx'));
  const isProductionMode =
    process.env.NODE_ENV === 'production' ||
    (!runningUnderTsx && fs.existsSync(path.join(distPath, 'index.html')));

  if (isProductionMode) {
    app.use(express.static(distPath));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: disableHmr ? false : undefined,
        hmr: disableHmr ? false : { server: httpServer },
        watch: disableHmr ? null : {},
      },
      plugins: disableHmr
        ? [
            {
              name: 'silence-disabled-hmr-client',
              enforce: 'post',
              transform(code, id) {
                if (id.includes('vite/dist/client/client.mjs')) {
                  return code
                    .replace(
                      'transport.connect(createHMRHandler(handleMessage));',
                      '/* HMR disabled via DISABLE_HMR=true */',
                    )
                    .replace(
                      'else throw new SendBeforeConnectError("send was called before connect");',
                      'else return;',
                    )
                    .replace(
                      'else throw new SendBeforeConnectError("invoke was called before connect");',
                      'else return undefined;',
                    );
                }
                return null;
              },
            },
          ]
        : [],
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Classic Arcade server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
