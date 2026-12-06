import type { LocationCoordinates } from '../../types/location';

/** Accept decoded API coordinates and legacy JSON strings, preserving [y, x] order. */
export function parseLocationCoordinates(value: unknown): LocationCoordinates {
    try {
        for (let depth = 0; depth < 2 && typeof value === 'string'; depth++) {
            value = JSON.parse(value);
        }
    } catch {
        return [];
    }
    if (!Array.isArray(value)) return [];

    const coordinates: LocationCoordinates = [];
    for (const pair of value) {
        if (!Array.isArray(pair) || pair.length !== 2
            || !pair.every(coordinate => typeof coordinate === 'number'
                && Number.isFinite(coordinate) && coordinate >= 0 && coordinate <= 1)) return [];
        // Editors mutate their working coordinates; never mutate query-cache arrays.
        coordinates.push([pair[0], pair[1]]);
    }
    return coordinates;
}
