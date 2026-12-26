import { useEffect, useRef } from 'react';
import { ANSWER_FEEDBACK_MS } from '../gameRules';

export const useAnswerCooldown = (isPlaying: () => boolean, gameEnded: boolean, showingFeedback: boolean, ready = true) => {
  const canAnswer = ready && !gameEnded && !showingFeedback;
  const busy = useRef(false);
  const focusedAnswer = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const button = focusedAnswer.current;
    if (!canAnswer || !button) {return;}
    focusedAnswer.current = null;
    // Disabled buttons lose keyboard focus; never undo a move to another control.
    if (button.isConnected && document.activeElement === document.body) {
      button.focus({ preventScroll: true });
    }
  }, [canAnswer]);
  const timeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timeout.current !== null) {clearTimeout(timeout.current);}
  }, []);

  const tryAnswer = (): boolean => {
    if (!canAnswer || busy.current || !isPlaying()) {return false;}
    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLButtonElement) {
      focusedAnswer.current = document.activeElement;
    }
    busy.current = true;
    return true;
  };
  const afterFeedback = (next: () => void): void => {
    timeout.current = setTimeout(() => {
      busy.current = false;
      if (isPlaying()) {next();}
    }, ANSWER_FEEDBACK_MS);
  };
  return { canAnswer, tryAnswer, afterFeedback };
};
