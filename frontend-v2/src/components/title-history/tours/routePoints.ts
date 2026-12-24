/** What the route map needs to know about a stop. */
export interface RouteStop {
  ordinal: number;
  venue_name: string;
  scheduled_on: string | null;
}

export interface RoutePoint<Stop extends RouteStop = RouteStop> {
  stop: Stop;
  /** Percent position on the region map; null when the place has no usable coordinates. */
  point: { x: number; y: number } | null;
}

/** Converts normalized map coordinates (origin bottom-left) to percent offsets from top-left. */
export function mapPoint(x: number | null | undefined, y: number | null | undefined): RoutePoint['point'] {
  if (typeof x !== 'number' || typeof y !== 'number') return null;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (x < 0 || x > 1 || y < 0 || y > 1) return null;
  return { x: x * 100, y: (1 - y) * 100 };
}
