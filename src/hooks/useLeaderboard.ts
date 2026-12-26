import { useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { fetchRankingsForModeWithStatus } from '../services/rankingService';
import { getPlayerDataRevision, observePlayerDataDeletion } from '../services/playerDataRevision';
import type { GameMode, IslandRegion, RankingEntry, RankingPeriod } from '../types';
import { useModerationRevision } from './useModerationRevision';

type Snapshot = { entries: RankingEntry[]; state: 'current' | 'cached' | 'unavailable' };
const EMPTY: RankingEntry[] = [];

export const useLeaderboard = (
  mode: GameMode,
  region: IslandRegion,
  period: RankingPeriod,
  revision: number,
  { enabled = true, requireFresh = false }: { enabled?: boolean; requireFresh?: boolean } = {},
) => {
  const moderationRevision = useModerationRevision();
  const [retryCount, setRetryCount] = useState(0);
  const [deletionRevision, setDeletionRevision] = useState(0);
  const [waitingForDeletion, setWaitingForDeletion] = useState(false);
  const deletionSequence = useRef(0);
  const [snapshot, setSnapshot] = useState<{ key: string; value: Snapshot } | null>(null);
  const key = `${mode}:${region}:${period}:${revision}:${moderationRevision}:${retryCount}:${deletionRevision}:${requireFresh}`;

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') {return undefined;}
    let active = true;
    const stop = observePlayerDataDeletion(() => {
      const sequence = ++deletionSequence.current;
      setWaitingForDeletion(true);
      void getPlayerDataRevision().catch(() => null).then(() => {
        if (active && sequence === deletionSequence.current) {
          setDeletionRevision((value) => value + 1);
          setWaitingForDeletion(false);
        }
      });
    });
    return () => {active = false; stop();};
  }, []);

  useEffect(() => {
    if (!enabled || waitingForDeletion) {return undefined;}
    const request = new AbortController();
    void fetchRankingsForModeWithStatus(mode, period, region, { signal: request.signal, requireFresh })
      .then(({ entries, source, stale }) => {
        if (!request.signal.aborted) {setSnapshot({ key, value: { entries, state: source !== 'remote' || stale ? 'cached' : 'current' } });}
      })
      .catch(() => {
        if (!request.signal.aborted) {setSnapshot({ key, value: { entries: EMPTY, state: 'unavailable' } });}
      });
    return () => request.abort();
  }, [mode, region, period, key, enabled, requireFresh, waitingForDeletion]);

  const current = !waitingForDeletion && snapshot?.key === key ? snapshot.value : null;
  return {
    entries: current?.entries ?? EMPTY,
    isLoading: !current,
    state: current?.state,
    retry: () => setRetryCount((count) => count + 1),
  };
};
