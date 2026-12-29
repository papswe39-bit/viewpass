import { createClient } from "@supabase/supabase-js";

export interface DailyVideoTaskRow {
  utc_day_key: string;
  slot_index: number;
  video_id: string;
  title_key: string;
  fallback_title: string;
  playback_url: string;
  duration_sec: number;
  watched_sec: number;
  confirmed_at: string | null;
}

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || "";
const SUPABASE_ANON_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || "";

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

export function isSupabaseConfigured(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
}

export async function fetchDailyVideosFromSupabase(params: {
  userId: string;
  vipLevel: number;
  dailyQuota: number;
  antiRepeatDays?: number;
}): Promise<DailyVideoTaskRow[] | null> {
  if (!isSupabaseConfigured()) return null;

  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/get_or_create_daily_videos`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
    },
    body: JSON.stringify({
      p_user_id: params.userId,
      p_vip_level: params.vipLevel,
      p_daily_quota: params.dailyQuota,
      p_anti_repeat_days: params.antiRepeatDays ?? 7,
    }),
  });

  if (!res.ok) return null;
  const data = (await res.json()) as DailyVideoTaskRow[];
  return Array.isArray(data) ? data : null;
}
