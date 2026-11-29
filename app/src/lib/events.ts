type Listener = () => void;

export function emitter() {
  const listeners = new Set<Listener>();
  return {
    on(fn: Listener) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    emit: () => listeners.forEach((fn) => fn()),
  };
}

export const notesChanged = emitter();
export const syncStatusChanged = emitter();
