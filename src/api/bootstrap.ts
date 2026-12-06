export const DEFAULT_BOOTSTRAP_URL = 'http://oc.mcl0.cn/bootstrap.json';

export interface UpdateInfo {
  versionCode: number;
  versionName: string;
  changelog: string;
  apkUrl: string;
  apkObjectKey: string;
  apkSize: number;
  sha256: string;
  force: boolean;
}

export interface Announcement {
  id: string;
  title: string;
  body: string;
  force: boolean;
  url: string;
}

export interface BootstrapResult {
  schemaVersion: number;
  updatedAt: number;
  baseUrl: string;
  backupUrls: string[];
  serverKeys: Array<{ key_id: number; public_hex: string; active: boolean; created_at: number }>;
  announcement: Announcement | null;
  stableUpdate: UpdateInfo | null;
  devUpdate: UpdateInfo | null;
}

function parseUpdate(raw: any): UpdateInfo | null {
  if (!raw || typeof raw !== 'object') return null;
  const code = Number(raw.version_code ?? 0);
  if (!(code > 0)) return null;
  return {
    versionCode: code,
    versionName: String(raw.version_name ?? ''),
    changelog: String(raw.changelog ?? ''),
    apkUrl: String(raw.apk_url ?? ''),
    apkObjectKey: String(raw.apk_object_key ?? ''),
    apkSize: Number(raw.apk_size ?? 0),
    sha256: String(raw.sha256 ?? ''),
    force: !!raw.force,
  };
}

export function pickBestUpdate(stable: UpdateInfo | null, dev: UpdateInfo | null, devEnabled: boolean): UpdateInfo | null {
  if (!devEnabled || dev === null) return stable;
  if (stable === null || dev.versionCode >= stable.versionCode) return dev;
  return stable;
}

export async function fetchBootstrap(url = DEFAULT_BOOTSTRAP_URL): Promise<BootstrapResult> {
  const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`bootstrap HTTP ${res.status}`);
  const raw = (await res.json()) as any;
  return {
    schemaVersion: Number(raw.schema_version ?? 0),
    updatedAt: Number(raw.updated_at ?? 0),
    baseUrl: String(raw.base_url ?? '').replace(/\/+$/, ''),
    backupUrls: Array.isArray(raw.backup_urls) ? raw.backup_urls : [],
    serverKeys: Array.isArray(raw.server_keys) ? raw.server_keys : [],
    announcement: raw.announcement ?? null,
    stableUpdate: parseUpdate(raw.update),
    devUpdate: parseUpdate(raw.dev_update),
  };
}
