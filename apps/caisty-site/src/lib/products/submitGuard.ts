/** Prevents overlapping catalog writes from double-clicks or repeated submits. */
export function createSubmitGuard() {
  let inFlight = false;

  return {
    get busy() {
      return inFlight;
    },
    async run<T>(fn: () => Promise<T>): Promise<T | null> {
      if (inFlight) return null;
      inFlight = true;
      try {
        return await fn();
      } finally {
        inFlight = false;
      }
    },
  };
}
