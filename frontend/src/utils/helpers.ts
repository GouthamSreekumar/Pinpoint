export function normalizeLongitude(lng: number): number {
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}

export function formatDistance(distanceKm: number | null): string {
  if (distanceKm === null || Number.isNaN(distanceKm)) {
    return 'No guess';
  }
  if (distanceKm < 1) {
    return `${Math.round(distanceKm * 1000)} m`;
  }
  if (distanceKm < 100) {
    return `${distanceKm.toFixed(1)} km`;
  }
  return `${Math.round(distanceKm).toLocaleString()} km`;
}

export function formatTimeRemaining(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below for non-HTTPS LAN origins
    }
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function getTabClientId(): string {
  const key = 'friends_geoguess_client_id';
  let id = sessionStorage.getItem(key);
  if (!id) {
    id =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    sessionStorage.setItem(key, id);
  }
  return id;
}

export function getSavedRoomNickname(roomCode?: string): string {
  if (roomCode) {
    const roomNick = sessionStorage.getItem(`friends_geoguess_nick_${roomCode.toUpperCase()}`);
    if (roomNick) return roomNick;
  }
  return sessionStorage.getItem('friends_geoguess_nick') ?? '';
}

export function saveRoomNickname(nickname: string, roomCode?: string): void {
  const clean = nickname.trim();
  if (!clean) return;
  sessionStorage.setItem('friends_geoguess_nick', clean);
  if (roomCode) {
    sessionStorage.setItem(`friends_geoguess_nick_${roomCode.toUpperCase()}`, clean);
  }
}
