const SNAPSHOT_VERSION = 1;

export interface ScanSnapshot {
  version: number;
  phase: string;
  scanned: number;
  total: number;
  timestamp: number;
  startTime?: number;
}

type SnapshotType = 'prScan' | 'orgScan' | 'switch';

const SNAPSHOT_FRESHNESS: Record<SnapshotType, number> = {
  prScan: 150_000,
  orgScan: 360_000,
  switch: 150_000,
};

function snapshotKey(type: SnapshotType, orgId: string): string {
  return `tinyops:${type}-snapshot:${orgId}`;
}

export function saveScanSnapshot(
  type: SnapshotType,
  orgId: string,
  snapshot: Omit<ScanSnapshot, 'version'>,
): void {
  try {
    localStorage.setItem(
      snapshotKey(type, orgId),
      JSON.stringify({ ...snapshot, version: SNAPSHOT_VERSION }),
    );
  } catch { /* intentional: localStorage may throw on quota exceeded */ }
}

export function getScanSnapshot(type: SnapshotType, orgId: string): ScanSnapshot | null {
  try {
    const raw = localStorage.getItem(snapshotKey(type, orgId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed.version !== SNAPSHOT_VERSION || typeof parsed.scanned !== 'number') return null;
    if (Date.now() - parsed.timestamp > SNAPSHOT_FRESHNESS[type]) {
      localStorage.removeItem(snapshotKey(type, orgId));
      return null;
    }
    return parsed as ScanSnapshot;
  } catch {
    return null;
  }
}

export function clearScanSnapshot(type: SnapshotType, orgId: string): void {
  try {
    localStorage.removeItem(snapshotKey(type, orgId));
  } catch { /* intentional: localStorage may throw in private browsing */ }
}
