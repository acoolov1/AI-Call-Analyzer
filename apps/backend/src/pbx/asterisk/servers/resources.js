/**
 * A server's OS resources (CPU, load, memory, disk, uptime), read over SSH from /proc and
 * coreutils. Used by the Resources section and by its status dot.
 */

/** Past these the Resources dot turns amber. Calls suffer before the CPU is fully busy. */
export const RESOURCE_LIMITS = Object.freeze({
  loadPerCore: 0.7, // 5-minute load average, per core
  memFreePct: 10,
  diskUsedPct: 85,
});

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * Shell printing each reading after a `==NAME==` marker (read back with markedSections).
 * `sampleCpu` adds a CPU usage sample: /proc/stat read twice, one second apart.
 */
export function resourcesCommand({ sampleCpu = false } = {}) {
  return [
    "echo '==LOAD=='", 'cat /proc/loadavg 2>/dev/null',
    "echo '==NPROC=='", 'nproc 2>/dev/null',
    "echo '==MEM=='", "free -b 2>/dev/null | awk '/^Mem:/{print \"M\",$2,$3,$7} /^Swap:/{print \"S\",$2,$3}'",
    "echo '==DISK=='", 'df -PB1 / 2>/dev/null | tail -n1',
    "echo '==UP=='", 'cat /proc/uptime 2>/dev/null',
    "echo '==CPUMODEL=='", "grep -m1 'model name' /proc/cpuinfo 2>/dev/null | cut -d: -f2-",
    ...(sampleCpu ? ["echo '==CPUSTAT=='", 'head -n1 /proc/stat; sleep 1; head -n1 /proc/stat'] : []),
  ].join('; ');
}

/**
 * CPU busy % between two `cpu ...` lines of /proc/stat. Fields: user nice system idle iowait
 * irq softirq steal (guest time is already counted in user); idle + iowait is idle.
 */
function cpuBusyPct(block) {
  const samples = String(block || '').split('\n')
    .filter((l) => l.startsWith('cpu '))
    .map((l) => l.trim().split(/\s+/).slice(1, 9).map(Number));
  if (samples.length !== 2 || samples.some((s) => s.length < 8 || s.some((n) => !Number.isFinite(n)))) return null;
  const [a, b] = samples;
  const total = b.reduce((sum, n) => sum + n, 0) - a.reduce((sum, n) => sum + n, 0);
  const idle = (b[3] + b[4]) - (a[3] + a[4]);
  return total > 0 ? Math.round(100 * (1 - idle / total)) : null;
}

/** Parse resourcesCommand output (as markedSections). */
export function parseResources(sections) {
  const loadParts = String(sections.LOAD || '').trim().split(/\s+/);

  let mem = { total: null, used: null, available: null };
  let swap = { total: null, used: null };
  for (const line of String(sections.MEM || '').trim().split('\n')) {
    const t = line.trim().split(/\s+/);
    if (t[0] === 'M') mem = { total: num(t[1]), used: num(t[2]), available: num(t[3]) };
    else if (t[0] === 'S') swap = { total: num(t[1]), used: num(t[2]) };
  }

  // df -PB1 /: Filesystem 1B-blocks Used Available Capacity Mounted-on
  const d = String(sections.DISK || '').trim().split(/\s+/);

  return {
    cpuPct: cpuBusyPct(sections.CPUSTAT),
    loadavg: [num(loadParts[0]), num(loadParts[1]), num(loadParts[2])],
    cores: num(String(sections.NPROC || '').trim()),
    cpuModel: String(sections.CPUMODEL || '').trim() || null,
    mem,
    swap,
    disk: {
      total: num(d[1]),
      used: num(d[2]),
      available: num(d[3]),
      usePct: d[4] ? num(String(d[4]).replace('%', '')) : null,
      mount: d[5] || '/',
    },
    uptimeSeconds: num(String(sections.UP || '').trim().split(/\s+/)[0]),
  };
}

/** What's over RESOURCE_LIMITS, as readable lines (empty when all is fine). */
export function resourceWarnings(r) {
  const warnings = [];
  const load5 = r.loadavg[1];
  if (load5 != null && r.cores && load5 >= r.cores * RESOURCE_LIMITS.loadPerCore) {
    warnings.push(`5-minute load ${load5.toFixed(2)} on ${r.cores} cores`);
  }
  if (r.mem.total && r.mem.available != null) {
    const freePct = Math.round((100 * r.mem.available) / r.mem.total);
    if (freePct < RESOURCE_LIMITS.memFreePct) warnings.push(`Only ${freePct}% of memory free`);
  }
  if (r.disk.usePct != null && r.disk.usePct >= RESOURCE_LIMITS.diskUsedPct) {
    warnings.push(`Disk ${r.disk.usePct}% full`);
  }
  return warnings;
}
