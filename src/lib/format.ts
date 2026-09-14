export function formatClock(ms: number | undefined | null): string {
  if (ms == null || isNaN(ms)) return "--:--:--";
  const d = new Date(ms);
  const pad = (n: number) => n.toString().padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function formatAgo(ms: number | undefined | null, now = Date.now()): string {
  if (ms == null || isNaN(ms)) return "never";
  const seconds = Math.max(0, Math.round((now - ms) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function isStale(lastSeenMs: number | undefined, timeoutMs = 10000): boolean {
  if (!lastSeenMs) return true;
  return Date.now() - lastSeenMs > timeoutMs;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
