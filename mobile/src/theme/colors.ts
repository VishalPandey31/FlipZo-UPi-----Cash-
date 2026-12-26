export const Colors = {
  primary: '#6D28D9',
  primaryDark: '#5B21B6',
  primaryLight: '#F3EEFF',
  primarySoft: '#EFE8FF',
  navy: '#0F172A',
  bg: '#F8F6FF',
  card: '#FFFFFF',
  border: '#E2E8F0',
  textMuted: '#64748B',
  success: '#15803D',
  successBg: '#E7F8EE',
  warning: '#B45309',
  warningBg: '#FFFBEB',
  warningBorder: '#F3DFAA',
  danger: '#BE123C',
  dangerBg: '#FFF1F2',
  dangerBorder: '#FECDD3',
} as const;

export function formatINR(amount: number): string {
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function formatDistanceCompact(km: number): string {
  const meters = Math.round(km * 1000);
  if (meters < 1000) return `${Math.max(10, meters)} m`;
  return `${km.toFixed(1)} km`;
}

export function formatUserRating(rep?: {
  score?: number;
  totalRatings?: number;
  completedExchanges?: number;
}): string {
  const ratingsCount = rep?.totalRatings ?? 0;
  const swapsCount = rep?.completedExchanges ?? 0;
  if (ratingsCount === 0 && swapsCount === 0) {
    return '0.0';
  }
  return typeof rep?.score === 'number' && rep.score > 0 ? rep.score.toFixed(1) : '0.0';
}
