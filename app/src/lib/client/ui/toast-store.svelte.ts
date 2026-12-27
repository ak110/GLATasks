type Toast = {
  id: number;
  message: string;
  onDismiss?: () => void;
};

let nextId = 0;
let toasts = $state<Toast[]>([]);

export function getToasts(): Toast[] {
  return toasts;
}

const MIN_TOAST_MS = 5000;

const TOAST_MS_PER_CHAR = 150;

export function getToastDurationMs(message: string): number {
  return Math.max(MIN_TOAST_MS, message.length * TOAST_MS_PER_CHAR);
}

export function showErrorToast(
  message: string,
  options?: { onDismiss?: () => void },
): number {
  const id = nextId++;
  toasts = [...toasts, { id, message, onDismiss: options?.onDismiss }];
  setTimeout(() => dismissToast(id), getToastDurationMs(message));
  return id;
}

export function dismissToast(id: number): void {
  const removed = toasts.find((t) => t.id === id);
  if (!removed) return;
  toasts = toasts.filter((t) => t.id !== id);
  removed.onDismiss?.();
}
