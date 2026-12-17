// Helpers to name track files consistently (used by worker + DO).
export function trackExt(contentType = '') {
  const ct = String(contentType).toLowerCase();
  if (ct.includes('mp4')) return 'mp4';
  if (ct.includes('ogg') || ct.includes('opus')) return 'ogg';
  return 'webm';
}

export function trackKey(code, playerId, contentType) {
  return `sessions/${String(code).toUpperCase()}/${playerId}.${trackExt(contentType)}`;
}
