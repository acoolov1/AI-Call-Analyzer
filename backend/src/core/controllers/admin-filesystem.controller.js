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

/**
 * Resolve a user-supplied path against PROJECT_ROOT and guarantee containment.
 * Returns the absolute real path, or null if it escapes the jail / doesn't exist.
 */
function resolveInsideRoot(relPath) {
  const cleaned = String(relPath || '').replace(/\0/g, '');
  const abs = path.resolve(PROJECT_ROOT, cleaned.replace(/^[/\\]+/, ''));
  let real;
  try {
    real = fs.realpathSync(abs);
  } catch {
    return null;
  }
  if (real !== PROJECT_ROOT && !real.startsWith(PROJECT_ROOT + path.sep)) {
    return null; // escaped the jail (e.g. via symlink or ..)
  }
  return real;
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

      const [duAll, duSource, counts, largest, recent, disk] = await Promise.all([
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
        // Largest files (source only).
        execAsync(`bash -c "find '${R}' ${FIND_PRUNE} -type f -printf '%s\\t%p\\n' | sort -rn | head -10"`, opts)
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

      // --- largest files ---
      const largestFiles = largest
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          const [bytesStr, p] = line.split('\t');
          return { path: toRelative(p), sizeBytes: parseInt(bytesStr, 10) || 0 };
        });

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
        largestFiles,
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
   * GET /api/v1/admin/filesystem/dir?path=<relative>
   */
  static async listDirectory(req, res) {
    try {
      const target = resolveInsideRoot(req.query.path || '.');
      if (!target) {
        return res.status(400).json({ error: 'Invalid or out-of-bounds path' });
      }

      const stat = await fsp.stat(target);
      if (!stat.isDirectory()) {
        return res.status(400).json({ error: 'Not a directory' });
      }

      const dirents = await fsp.readdir(target, { withFileTypes: true });
      const entries = [];
      for (const d of dirents) {
        const abs = path.join(target, d.name);
        const isDir = d.isDirectory();
        let sizeBytes = null;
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
          path: toRelative(abs),
          isDir,
          isSymlink: d.isSymbolicLink(),
          sizeBytes,
          modified,
          childCount,
          heavy: isDir && HEAVY_DIRS.includes(d.name),
        });
      }

      // Directories first, then files; alphabetical within each group.
      entries.sort((a, b) => {
        if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
        return a.name.localeCompare(b.name);
      });

      res.json({ path: toRelative(target), parent: target === PROJECT_ROOT ? null : toRelative(path.dirname(target)), entries });
    } catch (error) {
      console.error('Error listing directory:', error);
      res.status(500).json({ error: 'Failed to list directory', message: error.message });
    }
  }
}
