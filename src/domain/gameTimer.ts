export const GAME_TICK_MS = 100;

// Display ticks are not the source of truth for answer deadlines.
export const createTimerDisplay = (initialTicks: number) => {
  let ticks = initialTicks;
  const listeners = new Set<() => void>();
  return {
    read: () => ticks,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {listeners.delete(listener);};
    },
    update(next: number) {
      if (next === ticks) {return;}
      ticks = next;
      listeners.forEach((listener) => listener());
    },
  };
};

export type TimerDisplay = Pick<ReturnType<typeof createTimerDisplay>, 'read' | 'subscribe'>;

export const remainingTicksAt = (
  deadlineMs: number,
  nowMs: number,
  tickMs: number = GAME_TICK_MS,
): number => {
  if (!Number.isFinite(deadlineMs) || !Number.isFinite(nowMs) || tickMs <= 0) {
    return 0;
  }

  return Math.max(0, Math.ceil((deadlineMs - nowMs) / tickMs));
};

export const adjustDeadlineByTicks = (
  deadlineMs: number,
  deltaTicks: number,
  tickMs: number = GAME_TICK_MS,
): number => {
  if (!Number.isFinite(deadlineMs) || !Number.isFinite(deltaTicks) || tickMs <= 0) {
    return deadlineMs;
  }

  return deadlineMs + Math.trunc(deltaTicks) * tickMs;
};
