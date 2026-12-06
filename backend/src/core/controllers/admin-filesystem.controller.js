import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

// The wisecall project root. Everything the browser can see is jailed inside this.
// Resolved from this file's location (controllers -> src -> backend -> <root>) so the
// project can be renamed/moved with no code changes; override with WISECALL_ROOT if needed.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = fs.realpathSync(
  process.env.WISECALL_ROOT || path.resolve(__dirname, '../../../..')
);

// Directories excluded from "source" metrics (deps / build output / vcs).
const HEAVY_DIRS = ['node_modules', '.next', '.git'];
const FIND_PRUNE = HEAVY_DIRS.map((d) => `-not -path '*/${d}/*'`).join(' ');

// Simple in-memory cache for the (heavier) metrics payload.
let metricsCache = { at: 0, data: null };
const METRICS_TTL_MS = 60 * 1000;

// Disk browser: whole root filesystem. Pseudo filesystems are hidden from the root listing.
const DISK_ROOT = '/';
const HIDDEN_AT_ROOT = new Set(['proc', 'sys', 'dev', 'run']);

// Directory sizes for the disk browser, from one `du` pass over the root filesystem.
// sudo -n so root-owned dirs (/root, postgres data) are counted; falls back to an unprivileged du.
const SIZE_DEPTH = 4;
const SIZES_TTL_MS = 10 * 60 * 1000;
let sizesCache = { at: 0, map: new Map() };
let sizesInFlight = null;

async function computeDirSizes() {
  const cmd = `du -xb --max-depth=${SIZE_DEPTH} ${DISK_ROOT}`;
  const opts = { maxBuffer: 50 * 1024 * 1024, timeout: 120000 };
  // du exits non-zero on any unreadable dir but still prints everything else.
  const run = (c) => execAsync(c, opts).then((r) => r.stdout).catch((e) => e.stdout || '');
  let out = await run(`sudo -n ${cmd} 2>/dev/null`);
  if (!out.trim()) out = await run(`${cmd} 2>/dev/null`);
  const map = new Map();
  for (const line of out.split('\n')) {
    const tab = line.indexOf('\t');
    if (tab > 0) map.set(line.slice(tab + 1), parseInt(line.slice(0, tab), 10) || 0);
  }
  return map;
}

/** Cached size map; first call waits for the scan, later calls refresh in the background. */
async function getDirSizes() {
  const stale = Date.now() - sizesCache.at > SIZES_TTL_MS;
  if (stale && !sizesInFlight) {
    sizesInFlight = computeDirSizes()
      .then((map) => { sizesCache = { at: Date.now(), map }; })
      .catch((error) => console.error('Error computing directory sizes:', error))
      .finally(() => { sizesInFlight = null; });
  }
  if (!sizesCache.at && sizesInFlight) await sizesInFlight;
  return sizesCache;
}

/** Resolve a user-supplied absolute path to its real path, or null if it doesn't exist. */
function resolveDiskPath(p) {
  const cleaned = String(p || DISK_ROOT).replace(/\0/g, '');
  try {
    return fs.realpathSync(path.resolve(DISK_ROOT, cleaned));
  } catch {
    return null;
  }
}

const toRelative = (abs) => {
  const rel = path.relative(PROJECT_ROOT, abs);
  return rel === '' ? '.' : rel;
};

export class AdminFilesystemController {
  /**
   * Footprint metrics for the wisecall project.
   * GET /api/v1/admin/filesystem
   */
  static async getFilesystemMetrics(req, res) {
    try {
      if (metricsCache.data && Date.now() - metricsCache.at < METRICS_TTL_MS) {
        return res.json({ ...metricsCache.data, cached: true });
      }

      const R = PROJECT_ROOT;
      const opts = { maxBuffer: 20 * 1024 * 1024, timeout: 25000 };

      const [duAll, duSource, counts, recent, disk] = await Promise.all([
        // Total size + per immediate directory breakdown (no -s: it conflicts with --max-depth).
        execAsync(`du -b --max-depth=1 "${R}"`, opts).then((r) => r.stdout).catch(() => ''),
        // "Source only" total (excludes node_modules/.next/.git).
        execAsync(`du -sb --exclude=node_modules --exclude=.next --exclude=.git "${R}"`, opts)
          .then((r) => r.stdout)
          .catch(() => ''),
        // File vs folder counts (source only).
        execAsync(`bash -c "find '${R}' ${FIND_PRUNE} -printf '%y\\n'"`, opts)
          .then((r) => r.stdout)
          .catch(() => ''),
        // Most recently modified files (source only).
        execAsync(
          `bash -c "find '${R}' ${FIND_PRUNE} -type f -printf '%T@\\t%s\\t%p\\n' | sort -rn | head -10"`,
          opts
        )
          .then((r) => r.stdout)
          .catch(() => ''),
        // Disk usage of the underlying volume.
        execAsync(`df -B1 --output=size,used,avail "${R}" | tail -1`, opts)
          .then((r) => r.stdout)
          .catch(() => ''),
      ]);

      // --- parse du breakdown ---
      let totalBytes = 0;
      const topLevel = [];
      for (const line of duAll.trim().split('\n').filter(Boolean)) {
        const [bytesStr, p] = line.split('\t');
        const bytes = parseInt(bytesStr, 10) || 0;
        if (!p) continue;
        if (path.resolve(p) === R) {
          totalBytes = bytes;
        } else {
          topLevel.push({ name: path.basename(p), sizeBytes: bytes });
        }
      }
      topLevel.sort((a, b) => b.sizeBytes - a.sizeBytes);

      const sourceBytes = parseInt((duSource.trim().split('\t')[0] || '0'), 10) || 0;

      // --- counts ---
      let fileCount = 0;
      let dirCount = 0;
      for (const ch of counts.trim().split('\n')) {
        if (ch === 'f') fileCount++;
        else if (ch === 'd') dirCount++;
      }

      // --- recent files ---
      const recentFiles = recent
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          const [ts, bytesStr, p] = line.split('\t');
          return {
            path: toRelative(p),
            sizeBytes: parseInt(bytesStr, 10) || 0,
            modified: new Date(parseFloat(ts) * 1000).toISOString(),
          };
        });

      // --- disk ---
      let diskInfo = { totalBytes: 0, usedBytes: 0, availBytes: 0, percentUsed: 0 };
      const dparts = disk.trim().split(/\s+/);
      if (dparts.length >= 3) {
        const total = parseInt(dparts[0], 10) || 0;
        const used = parseInt(dparts[1], 10) || 0;
        const avail = parseInt(dparts[2], 10) || 0;
        diskInfo = {
          totalBytes: total,
          usedBytes: used,
          availBytes: avail,
          percentUsed: total > 0 ? Math.round((used / total) * 1000) / 10 : 0,
        };
      }

      const data = {
        timestamp: Date.now(),
        root: PROJECT_ROOT,
        totalBytes,
        sourceBytes,
        dependencyBytes: Math.max(0, totalBytes - sourceBytes),
        fileCount,
        dirCount,
        topLevel,
        recentFiles,
        disk: diskInfo,
        cached: false,
      };

      metricsCache = { at: Date.now(), data };
      res.json(data);
    } catch (error) {
      console.error('Error fetching filesystem metrics:', error);
      res.status(500).json({ error: 'Failed to fetch filesystem metrics', message: error.message });
    }
  }

  /**
   * List the immediate children of a directory (metadata only, no contents).
   * GET /api/v1/admin/filesystem/dir?path=<absolute>
   */
  static async listDirectory(req, res) {
    try {
      const target = resolveDiskPath(req.query.path);
      if (!target) {
        return res.status(400).json({ error: 'Invalid path' });
      }

      const stat = await fsp.stat(target);
      if (!stat.isDirectory()) {
        return res.status(400).json({ error: 'Not a directory' });
      }

      const { at: sizesAt, map: sizes } = await getDirSizes();

      let dirents;
      let restricted = false;
      try {
        dirents = await fsp.readdir(target, { withFileTypes: true });
      } catch (err) {
        if (err.code !== 'EACCES') throw err;
        // Not readable by the app user: list subdirectories known from the (sudo) size scan.
        restricted = true;
        const prefix = target === DISK_ROOT ? DISK_ROOT : target + path.sep;
        dirents = [...sizes.keys()]
          .filter((p) => p.startsWith(prefix) && !p.slice(prefix.length).includes(path.sep))
          .map((p) => ({ name: p.slice(prefix.length), isDirectory: () => true, isSymbolicLink: () => false }));
      }

      const entries = [];
      for (const d of dirents) {
        if (target === DISK_ROOT && HIDDEN_AT_ROOT.has(d.name)) continue;
        const abs = path.join(target, d.name);
        const isDir = d.isDirectory();
        let sizeBytes = isDir ? (sizes.get(abs) ?? null) : null;
        let modified = null;
        let childCount = null;
        try {
          const st = await fsp.stat(abs); // follows symlinks; errors are tolerated below
          modified = st.mtime.toISOString();
          if (!isDir) sizeBytes = st.size;
        } catch {
          // dangling symlink / permission — still list the name
        }
        if (isDir) {
          try {
            childCount = (await fsp.readdir(abs)).length;
          } catch {
            childCount = null;
          }
        }
        entries.push({
          name: d.name,
          path: abs,
          isDir,
          isSymlink: d.isSymbolicLink(),
          sizeBytes,
          modified,
          childCount,
          heavy: isDir && HEAVY_DIRS.includes(d.name),
        });
      }

      // Directories first, then files; largest first within each group (unknown sizes last).
      entries.sort((a, b) => {
        if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
        const diff = (b.sizeBytes ?? -1) - (a.sizeBytes ?? -1);
        return diff || a.name.localeCompare(b.name);
      });

      res.json({
        path: target,
        parent: target === DISK_ROOT ? null : path.dirname(target),
        restricted,
        sizesAt: sizesAt ? new Date(sizesAt).toISOString() : null,
        entries,
      });
    } catch (error) {
      console.error('Error listing directory:', error);
      res.status(500).json({ error: 'Failed to list directory', message: error.message });
    }
  }
}
