import { useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { loadPlayerName } from '../services/playerService';
import { observePlayerDataDeletion, readPlayerDataRevisionSnapshot } from '../services/playerDataRevision';

export const useMyPageIdentity = (onDeletion: () => void, onError: () => void) => {
  const [name, setName] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const dataRevision = useRef<number | null>(null);
  const handlers = useRef({ onDeletion, onError });
  handlers.current = { onDeletion, onError };

  useEffect(() => {
    let active = true;
    let generation = 0;
    const stopObserving = Platform.OS === 'web' && typeof window !== 'undefined'
      ? observePlayerDataDeletion(() => {
        generation += 1;
        dataRevision.current = null;
        setName('');
        handlers.current.onDeletion();
        const current = generation;
        void readPlayerDataRevisionSnapshot().then((revision) => {
          if (active && generation === current) {dataRevision.current = revision;}
        }).catch(() => undefined);
      }) : undefined;
    void Promise.all([loadPlayerName(), readPlayerDataRevisionSnapshot()])
      .then(([savedName, revision]) => {
        if (active && generation === 0) {setName(savedName); dataRevision.current = revision;}
      })
      .catch(() => {if (active && generation === 0) {handlers.current.onError();}})
      .finally(() => {if (active) {setIsLoading(false);}});
    return () => {active = false; stopObserving?.();};
  }, []);

  return { name, setName, isLoading, dataRevision };
};
