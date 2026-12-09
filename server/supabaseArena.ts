// Authorized read-only Supabase Arena & Communities adapter for SENPAI.
// Never invents tournament winners, rankings, votes, or community stats.
// When Supabase credentials are not configured in server environment, returns an explicit unconfigured status.

const CACHE_TTL_MS = 60 * 1000;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const supabaseCache = new Map<string, CacheEntry<unknown>>();

function isSafeSupabaseUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '169.254.169.254' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function getSupabaseIntegrationStatus(): {
  connected: boolean;
  reason?: string;
} {
  const url = (process.env.SUPABASE_URL || '').trim();
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || '').trim();
  if (!url || !key) {
    return {
      connected: false,
      reason:
        'Supabase Arena & Communities backend is not configured yet (set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY or SUPABASE_ANON_KEY in server secrets).',
    };
  }
  if (!isSafeSupabaseUrl(url)) {
    return {
      connected: false,
      reason: 'SUPABASE_URL must be a valid external HTTPS URL.',
    };
  }
  return { connected: true };
}

async function querySupabaseTable<T>(
  table: string,
  params: Record<string, string>
): Promise<{ ok: true; data: T[] } | { ok: false; error: string }> {
  const status = getSupabaseIntegrationStatus();
  if (!status.connected) {
    return { ok: false, error: status.reason || 'Supabase is not connected.' };
  }

  // Strictly allowlist read-only Arena & Community tables
  const allowedTables = new Set([
    'arena_tournaments',
    'arena_results',
    'arena_standings',
    'communities',
    'community_highlights',
  ]);
  if (!allowedTables.has(table)) {
    return { ok: false, error: 'Requested resource is not permitted.' };
  }

  const baseUrl = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const apiKey = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    ''
  ).trim();

  const searchParams = new URLSearchParams(params);
  const fullUrl = `${baseUrl}/rest/v1/${table}?${searchParams.toString()}`;

  const cached = supabaseCache.get(fullUrl);
  if (cached && cached.expiresAt > Date.now()) {
    return { ok: true, data: cached.value as T[] };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  try {
    const resp = await fetch(fullUrl, {
      method: 'GET',
      headers: {
        apikey: apiKey,
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });

    if (!resp.ok) {
      return {
        ok: false,
        error: `Supabase query for ${table} returned HTTP ${resp.status}.`,
      };
    }

    const data = (await resp.json()) as T[];
    const rows = Array.isArray(data) ? data : [];
    supabaseCache.set(fullUrl, { value: rows, expiresAt: Date.now() + CACHE_TTL_MS });
    return { ok: true, data: rows };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to contact Supabase backend.',
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchVerifiedArenaResults(params: {
  scope?: 'latest_winner' | 'active_tournaments' | 'standings';
  tournamentName?: string;
  limit?: number;
}): Promise<Record<string, unknown>> {
  const status = getSupabaseIntegrationStatus();
  if (!status.connected) {
    return {
      connected: false,
      verified: false,
      source: 'supabase_arena',
      message:
        'Live Supabase Arena backend is not connected yet. Do NOT invent tournament winners, vote counts, or standings. Clearly explain to the user that verified live Arena results require connecting SUPABASE_URL and a Supabase API key in server secrets, while noting they can still browse ANIKORA’s interactive Arena tab.',
    };
  }

  const limit = String(Math.max(1, Math.min(10, Math.round(params.limit || 5))));
  const queryParams: Record<string, string> = {
    select: '*',
    order: 'created_at.desc',
    limit,
  };
  if (params.tournamentName?.trim()) {
    const safeName = params.tournamentName.trim().replace(/[%*(),]/g, '').slice(0, 80);
    if (safeName) {
      queryParams.title = `ilike.*${safeName}*`;
    }
  }

  const table =
    params.scope === 'standings'
      ? 'arena_standings'
      : params.scope === 'active_tournaments'
        ? 'arena_tournaments'
        : 'arena_results';

  const result = await querySupabaseTable<Record<string, unknown>>(table, queryParams);
  if (!result.ok) {
    return {
      connected: true,
      verified: false,
      source: 'supabase_arena',
      error: result.error,
      message:
        'Could not retrieve verified Arena records from Supabase right now. Do NOT fabricate winners or rankings.',
    };
  }

  return {
    connected: true,
    verified: true,
    source: 'supabase_arena',
    table,
    count: result.data.length,
    records: result.data,
  };
}

export async function fetchVerifiedCommunityHighlights(params: {
  topic?: string;
  limit?: number;
}): Promise<Record<string, unknown>> {
  const status = getSupabaseIntegrationStatus();
  if (!status.connected) {
    return {
      connected: false,
      verified: false,
      source: 'supabase_communities',
      message:
        'Live Supabase Communities backend is not connected yet. Do NOT invent member counts, community statistics, or rankings. Inform the user transparently and note that ANIKORA’s Community tab is available for discussions and debates.',
    };
  }

  const limit = String(Math.max(1, Math.min(10, Math.round(params.limit || 5))));
  const queryParams: Record<string, string> = {
    select: '*',
    order: 'created_at.desc',
    limit,
  };
  if (params.topic?.trim()) {
    const safeTopic = params.topic.trim().replace(/[%*(),]/g, '').slice(0, 60);
    if (safeTopic) {
      queryParams.name = `ilike.*${safeTopic}*`;
    }
  }

  const result = await querySupabaseTable<Record<string, unknown>>('communities', queryParams);
  if (!result.ok) {
    return {
      connected: true,
      verified: false,
      source: 'supabase_communities',
      error: result.error,
      message:
        'Could not retrieve verified Community records from Supabase right now. Do NOT fabricate community data.',
    };
  }

  return {
    connected: true,
    verified: true,
    source: 'supabase_communities',
    count: result.data.length,
    records: result.data,
  };
}
