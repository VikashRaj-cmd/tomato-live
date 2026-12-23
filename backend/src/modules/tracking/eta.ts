export interface Point {
  lat: number;
  lng: number;
}

const EARTH_RADIUS_KM = 6371;
const AVERAGE_SPEED_KMH = 20;

const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;

export const haversineKm = (a: Point, b: Point): number => {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);

  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;

  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
};

export const estimateEtaMinutes = (from: Point, to: Point): number =>
  Math.max(1, Math.ceil((haversineKm(from, to) / AVERAGE_SPEED_KMH) * 60));
