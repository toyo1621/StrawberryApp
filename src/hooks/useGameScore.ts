import { useRef, useState } from 'react';

export const useGameScore = () => {
  const [score, setScore] = useState(0);
  const scoreRef = useRef(0);
  const addPoints = (points: number) => {
    // Expiry can run before React commits the updated score.
    scoreRef.current += points;
    setScore(scoreRef.current);
  };
  return { score, scoreRef, addPoints };
};
