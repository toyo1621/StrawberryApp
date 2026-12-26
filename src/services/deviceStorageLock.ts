const tails = new Map<string, Promise<void>>();

export const settleStorageOperations = async (operations: Promise<unknown>[]): Promise<void> => {
  const results = await Promise.allSettled(operations);
  const failure = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
  if (failure) {throw failure.reason;}
};

export const withDeviceStorageLock = <T>(name: string, operation: () => Promise<T>): Promise<T> => {
  const run = async (): Promise<T> => typeof navigator !== 'undefined' && navigator.locks
    ? await navigator.locks.request<Promise<T>>(name, operation)
    : await operation();
  const previous = tails.get(name) ?? Promise.resolve();
  const result = previous.then(run, run);
  const tail = result.then(() => undefined, () => undefined);
  tails.set(name, tail);
  void tail.then(() => {if (tails.get(name) === tail) {tails.delete(name);}});
  return result;
};
