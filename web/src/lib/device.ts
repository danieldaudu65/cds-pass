/** Full 3D only on phones that can handle it, and never for people who prefer less motion. */
export function canUse3D(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false;
  const cores = navigator.hardwareConcurrency ?? 4;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
  const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
  if (saveData) return false;
  try {
    const c = document.createElement('canvas');
    if (!(c.getContext('webgl2') || c.getContext('webgl'))) return false;
  } catch {
    return false;
  }
  return cores >= 4 && mem >= 2;
}

export function getPosition(timeoutMs = 8000): Promise<{ lat: number; lng: number } | null> {
  return new Promise((resolve) => {
    if (!('geolocation' in navigator)) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 60_000 },
    );
  });
}

const DEVICE_KEY = 'cdspass:deviceId';
let memoryId = '';

/**
 * A random ID for this phone, made the first time CDS Pass opens and kept on the phone.
 * Used by "Tight security" (one phone = one check-in per meeting). It is not linked to the
 * phone's real hardware and contains nothing personal.
 */
export function getDeviceId(): string {
  try {
    const saved = localStorage.getItem(DEVICE_KEY);
    if (saved && /^[A-Za-z0-9-]{16,64}$/.test(saved)) return saved;
  } catch {
    /* storage blocked — fall back to memory */
  }
  if (!memoryId) {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes); // works on every phone browser, even without randomUUID
    memoryId = Array.from(bytes, (b: number) => b.toString(16).padStart(2, '0')).join('');
  }
  try {
    localStorage.setItem(DEVICE_KEY, memoryId);
  } catch {
    /* ignore */
  }
  return memoryId;
}
