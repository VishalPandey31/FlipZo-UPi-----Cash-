/**
 * Hyperlocal Spatial Indexing & Priority Dispatch Engine
 * Implements Base-32 Geohash spatial grid encoding, expanding-ring zone classification,
 * ETA estimation, and a generic Binary Heap Priority Queue for peer ranking.
 */

const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';

export function encodeGeohash(lat: number, lng: number, precision = 6): string {
  let latMin = -90;
  let latMax = 90;
  let lngMin = -180;
  let lngMax = 180;
  let isEvenBit = true;
  let bit = 0;
  let ch = 0;
  let hash = '';

  while (hash.length < precision) {
    if (isEvenBit) {
      const mid = (lngMin + lngMax) / 2;
      if (lng >= mid) {
        ch = (ch << 1) | 1;
        lngMin = mid;
      } else {
        ch <<= 1;
        lngMax = mid;
      }
    } else {
      const mid = (latMin + latMax) / 2;
      if (lat >= mid) {
        ch = (ch << 1) | 1;
        latMin = mid;
      } else {
        ch <<= 1;
        latMax = mid;
      }
    }
    isEvenBit = !isEvenBit;
    bit++;
    if (bit === 5) {
      hash += BASE32[ch];
      bit = 0;
      ch = 0;
    }
  }

  return hash;
}

export function estimateMeetupEtaMinutes(distanceKm: number): number {
  if (distanceKm <= 0.15) return 2;
  if (distanceKm <= 0.8) {
    return Math.max(2, Math.round(distanceKm * 12));
  }
  // Urban city two-wheeler / e-rickshaw / quick walk-transit blend (~18 km/h effective)
  return Math.max(4, Math.round((distanceKm / 18) * 60 + 2));
}

export function classifyDispatchRing(distanceKm: number): {
  ring: 1 | 2 | 3 | 4;
  label: string;
} {
  if (distanceKm <= 2) return { ring: 1, label: 'Ring 1 · Hyperlocal (0–2 km)' };
  if (distanceKm <= 5) return { ring: 2, label: 'Ring 2 · Neighborhood (2–5 km)' };
  if (distanceKm <= 10) return { ring: 3, label: 'Ring 3 · City Zone (5–10 km)' };
  if (distanceKm <= 25) return { ring: 4, label: 'Ring 4 · Extended Metro (10–25 km)' };
  return { ring: 4, label: `Ring 4 · Wide Metro (${Math.round(distanceKm)} km)` };
}

export class BinaryHeap<T> {
  private readonly items: T[] = [];

  constructor(private readonly compare: (a: T, b: T) => number) {}

  get size(): number {
    return this.items.length;
  }

  push(item: T): void {
    this.items.push(item);
    this.siftUp(this.items.length - 1);
  }

  pop(): T | undefined {
    if (this.items.length === 0) return undefined;
    const top = this.items[0];
    const last = this.items.pop()!;
    if (this.items.length > 0) {
      this.items[0] = last;
      this.siftDown(0);
    }
    return top;
  }

  drainSorted(): T[] {
    const out: T[] = [];
    while (this.items.length > 0) {
      const next = this.pop();
      if (next !== undefined) out.push(next);
    }
    return out;
  }

  private siftUp(idx: number): void {
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (this.compare(this.items[idx], this.items[parent]) < 0) {
        [this.items[idx], this.items[parent]] = [this.items[parent], this.items[idx]];
        idx = parent;
      } else {
        break;
      }
    }
  }

  private siftDown(idx: number): void {
    const n = this.items.length;
    while (true) {
      let best = idx;
      const left = idx * 2 + 1;
      const right = idx * 2 + 2;
      if (left < n && this.compare(this.items[left], this.items[best]) < 0) best = left;
      if (right < n && this.compare(this.items[right], this.items[best]) < 0) best = right;
      if (best === idx) break;
      [this.items[idx], this.items[best]] = [this.items[best], this.items[idx]];
      idx = best;
    }
  }
}

export interface DispatchTelemetry {
  geohashCell: string;
  scannedRadiusKm: number;
  activeRingLabel: string;
  compatibleCount: number;
  nearbyAlertedCount: number;
  closestEtaMinutes: number | null;
  dispatchLatencyMs: number;
}
