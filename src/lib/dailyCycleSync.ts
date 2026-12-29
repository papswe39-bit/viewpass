import { supabase } from './supabase';
import type { DailyVideoTask } from '../types';

export interface RemoteDailyCycleRecord {
  cycleKey: string;
  vipLevel: number;
  quota: number;
  completedCount: number;
  videos: DailyVideoTask[];
  updatedAt: string;
}

export async function fetchRemoteDailyCycle(
  userId: string,
  expectedCycleKey?: string
): Promise<RemoteDailyCycleRecord | null> {
  const { data, error } = await supabase
    .from('user_daily_cycles')
    .select('cycle_key, vip_level, quota, completed_count, videos_json, updated_at')
    .eq('user_id', userId)
    .maybeSingle();

  if (error || !data) return null;

  const cycleKey = String(data.cycle_key ?? '');
  if (expectedCycleKey && cycleKey !== expectedCycleKey) {
    return null;
  }

  return {
    cycleKey,
    vipLevel: Number(data.vip_level ?? 1),
    quota: Number(data.quota ?? 2),
    completedCount: Number(data.completed_count ?? 0),
    videos: Array.isArray(data.videos_json) ? (data.videos_json as DailyVideoTask[]) : [],
    updatedAt: String(data.updated_at ?? ''),
  };
}

export async function upsertRemoteDailyCycle(
  userId: string,
  payload: Omit<RemoteDailyCycleRecord, 'updatedAt'>
): Promise<boolean> {
  const { error } = await supabase.from('user_daily_cycles').upsert(
    {
      user_id: userId,
      cycle_key: payload.cycleKey,
      vip_level: payload.vipLevel,
      quota: payload.quota,
      completed_count: payload.completedCount,
      videos_json: payload.videos,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'user_id' }
  );

  return !error;
}