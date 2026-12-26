let suspensionCorrectionMs = 0;

export const elapsedTimeNow = (): number => Math.floor(globalThis.performance?.now?.() ?? Date.now()) + suspensionCorrectionMs;

export const accountForSuspension = (wallElapsedMs: number, elapsedMs: number): void => {
  suspensionCorrectionMs += Math.max(0, wallElapsedMs - elapsedMs);
};
