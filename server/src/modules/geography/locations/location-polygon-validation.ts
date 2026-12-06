import { isLocationPolygon, pointInsidePolygon, type MapPoint } from '../cities/city-location-matching';

const EPSILON = 1e-12;
function cross(a: MapPoint, b: MapPoint, c: MapPoint): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}
function onSegment(point: MapPoint, a: MapPoint, b: MapPoint): boolean {
  return Math.abs(cross(a, b, point)) <= EPSILON
    && point.x >= Math.min(a.x, b.x) - EPSILON && point.x <= Math.max(a.x, b.x) + EPSILON
    && point.y >= Math.min(a.y, b.y) - EPSILON && point.y <= Math.max(a.y, b.y) + EPSILON;
}
function properlyCross(a: MapPoint, b: MapPoint, c: MapPoint, d: MapPoint): boolean {
  const signs = [cross(a, b, c), cross(a, b, d), cross(c, d, a), cross(c, d, b)];
  return signs.every(value => Math.abs(value) > EPSILON) && signs[0] * signs[1] < 0 && signs[2] * signs[3] < 0;
}
function strictlyInside(point: MapPoint, polygon: readonly MapPoint[]): boolean {
  return pointInsidePolygon(point, polygon)
    && !polygon.some((a, index) => onSegment(point, a, polygon[(index + 1) % polygon.length]));
}

export function isSimpleLocationPolygon(polygon: readonly MapPoint[]): boolean {
  if (!isLocationPolygon(polygon)) return false;
  for (let index = 0; index < polygon.length; index++) {
    const a = polygon[index], b = polygon[(index + 1) % polygon.length];
    if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-10) return false;
    for (let other = index + 1; other < polygon.length; other++) {
      if (other === index + 1 || (index === 0 && other === polygon.length - 1)) continue;
      const c = polygon[other], d = polygon[(other + 1) % polygon.length];
      if (properlyCross(a, b, c, d) || onSegment(a, c, d) || onSegment(b, c, d)
        || onSegment(c, a, b) || onSegment(d, a, b)) return false;
    }
  }
  return true;
}

/** Tests positive-area overlap, allowing shared borders and respecting legacy even-odd rings. */
export function locationPolygonsOverlap(left: readonly MapPoint[], right: readonly MapPoint[]): boolean {
  const bounds = (polygon: readonly MapPoint[]): number[] => [Math.min(...polygon.map(p => p.x)), Math.max(...polygon.map(p => p.x)),
    Math.min(...polygon.map(p => p.y)), Math.max(...polygon.map(p => p.y))];
  const a = bounds(left), b = bounds(right);
  if (a[1] <= b[0] || b[1] <= a[0] || a[3] <= b[2] || b[3] <= a[2]) return false;
  for (const [polygon, other] of [[left, right], [right, left]]) {
    for (let index = 0; index < polygon.length; index++) {
      const start = polygon[index], end = polygon[(index + 1) % polygon.length];
      const middle = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
      if (strictlyInside(start, other) || strictlyInside(middle, other)) return true;
      for (let edge = 0; edge < other.length; edge++) {
        if (properlyCross(start, end, other[edge], other[(edge + 1) % other.length])) return true;
      }
      // Coincident boundaries (including identical polygons) need a point just inside both interiors.
      const length = Math.hypot(end.x - start.x, end.y - start.y);
      if (length === 0) continue;
      const step = Math.min(length * 1e-5, 1e-7);
      for (const sign of [-1, 1]) {
        const probe = { x: middle.x + sign * (end.y - start.y) / length * step,
          y: middle.y - sign * (end.x - start.x) / length * step };
        if (strictlyInside(probe, polygon) && strictlyInside(probe, other)) return true;
      }
    }
  }
  return false;
}
