import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { adjustDeadlineByTicks, GAME_TICK_MS, remainingTicksAt } from '../domain/gameTimer';
import { accountForSuspension, elapsedTimeNow } from '../domain/elapsedTime';

type GameTimerOptions = {
  initialTicks: number;
  maximumDurationTicks: number;
  onExpire: (endedAt: number) => void;
  ready?: boolean;
  waitingForImages?: boolean;
  onStart?: (startedAt: number) => void;
};

type GameTimer = {
  adjustTime: (deltaTicks: number) => void;
  isPlaying: () => boolean;
  gameEnded: boolean;
  gameEndedRef: React.MutableRefObject<boolean>;
  timeLeft: number;
};

export const useGameTimer = ({ initialTicks, maximumDurationTicks, onExpire, ready = true, waitingForImages = false, onStart }: GameTimerOptions): GameTimer => {
  const [timeLeft, setTimeLeft] = useState(initialTicks);
  const [gameEnded, setGameEnded] = useState(false);
  const deadlineRef = useRef(0);
  const hardDeadlineRef = useRef(0);
  const waitingSince = useRef<number | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const gameEndedRef = useRef(false);
  const onExpireRef = useRef(onExpire);

  useEffect(() => {
    onExpireRef.current = onExpire;
  }, [onExpire]);

  const stopInterval = useCallback(() => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  }, []);

  const finish = useCallback((endedAt: number) => {
    if (gameEndedRef.current) {
      return;
    }

    gameEndedRef.current = true;
    setGameEnded(true);
    setTimeLeft(0);
    stopInterval();
    onExpireRef.current(endedAt);
  }, [stopInterval]);

  const readRemainingTime = useCallback(() => {
    const now = elapsedTimeNow();
    // Image delays must not extend the session limit or consume playable time.
    const waitMs = waitingSince.current === null ? 0 : now - waitingSince.current;
    return remainingTicksAt(Math.min(deadlineRef.current + waitMs, hardDeadlineRef.current), now);
  }, []);

  const isPlaying = useCallback(() => {
    if (gameEndedRef.current || deadlineRef.current === 0) {return false;}
    // A delayed interval may leave an expired answer enabled on screen.
    if (readRemainingTime() === 0) {
      finish(Math.min(deadlineRef.current, hardDeadlineRef.current));
      return false;
    }
    return true;
  }, [finish, readRemainingTime]);

  const updateTime = useCallback(() => {
    const remaining = readRemainingTime();
    setTimeLeft((current) => current === remaining ? current : remaining);
    if (remaining === 0) {
      finish(Math.min(deadlineRef.current, hardDeadlineRef.current));
    }
  }, [finish, readRemainingTime]);

  useEffect(() => {
    if (!ready) {return undefined;}
    const startedAt = elapsedTimeNow();
    onStart?.(startedAt);
    deadlineRef.current = startedAt + initialTicks * GAME_TICK_MS;
    hardDeadlineRef.current = startedAt + maximumDurationTicks * GAME_TICK_MS;
    let inactiveAt: { wall: number; elapsed: number } | null = AppState.currentState === 'active'
      ? null : { wall: Date.now(), elapsed: elapsedTimeNow() };
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        inactiveAt ??= { wall: Date.now(), elapsed: elapsedTimeNow() };
      } else if (inactiveAt) {
        accountForSuspension(Date.now() - inactiveAt.wall, elapsedTimeNow() - inactiveAt.elapsed);
        inactiveAt = null;
        updateTime();
      }
    });
    intervalRef.current = setInterval(updateTime, GAME_TICK_MS);

    return () => {subscription?.remove(); stopInterval();};
  }, [initialTicks, maximumDurationTicks, onStart, ready, stopInterval, updateTime]);

  useEffect(() => {
    if (!ready || gameEndedRef.current) {return;}
    if (waitingForImages) {
      waitingSince.current = elapsedTimeNow();
    } else if (waitingSince.current !== null) {
      deadlineRef.current = Math.min(
        deadlineRef.current + (elapsedTimeNow() - waitingSince.current),
        hardDeadlineRef.current,
      );
      waitingSince.current = null;
      updateTime();
    }
  }, [ready, waitingForImages, updateTime]);

  const adjustTime = useCallback((deltaTicks: number) => {
    if (gameEndedRef.current || !Number.isFinite(deltaTicks)) {
      return;
    }

    deadlineRef.current = Math.min(
      adjustDeadlineByTicks(deadlineRef.current, deltaTicks),
      hardDeadlineRef.current,
    );
    if (readRemainingTime() === 0) {finish(elapsedTimeNow());} else {updateTime();}
  }, [finish, readRemainingTime, updateTime]);

  return { adjustTime, isPlaying, gameEnded, gameEndedRef, timeLeft };
};
