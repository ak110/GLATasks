let serverOffset = 0;
let serverOffsetLowerBound = 0;
const offsetListeners = new Set<(offset: number) => void>();

export function getServerOffset(): number {
  return serverOffset;
}

export function getServerOffsetLowerBound(): number {
  return serverOffsetLowerBound;
}

export function setServerOffset(value: number, lowerBound = value): void {
  serverOffset = value;
  serverOffsetLowerBound = lowerBound;
  for (const cb of offsetListeners) {
    cb(value);
  }
}

export function onOffsetChange(cb: (offset: number) => void): () => void {
  offsetListeners.add(cb);
  return () => offsetListeners.delete(cb);
}
