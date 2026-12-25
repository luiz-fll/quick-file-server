export function formatSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const unit = units[unitIndex] ?? 'TB';
  const rounded = value >= 10 ? value.toFixed(0) : value.toFixed(1);
  return `${rounded} ${unit}`;
}

export function encodeDirectorySegments(segments: readonly string[]): string {
  if (segments.length === 0) {
    return '/';
  }
  return `/${segments.map((segment) => encodeURIComponent(segment)).join('/')}/`;
}
