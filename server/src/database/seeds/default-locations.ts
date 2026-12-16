import { readDataFile } from '../../infrastructure/data-files';

export interface Terrain {
  id: number;
  code: string;
  name: string;
  description: string;
  defaultField?: string; // matches one of your field codes, e.g. "Forest Field"
}

export const defaultTerrains: Terrain[] = readDataFile('seeds/default-terrains.json');

export interface SpawnRule {
  pokemonId: number;
  highSpawn: string[];                 // terrain codes
  mediumSpawn: string[];
  lowSpawn: string[];
  baseSpawn: 'common' | 'uncommon' | 'rare' | 'event' | 'very_rare';
  time?: ('day' | 'night' | 'dawn' | 'dusk')[];
  season?: ('spring' | 'summer' | 'autumn' | 'winter')[];
  minLevel: number;
  maxLevel: number;
}

export interface Location {
  id: number;
  name: string;
  regionId: number;
  description?: string;
  population?: number;
  travelTime?: number;                 // 1-5 scale
  accessibility?: number;              // 1-5 scale
  defaultField?: string;               // e.g. 'Grassy Field'
  /** % breakdown of each terrain present (keys = defaultTerrains codes) */
  terrainMix: Record<string, number>;
  coordinates?: string;           // JSON array of coordinate pairs
}

export interface RegionGenerationSpawn {
  regionId: number;
  generation: number;
  rate: number;               // relative weight
}



export const defaultLocations: Location[] = readDataFile('seeds/default-locations.json');

// TODO: Spawn rules cover only Pokemon #1-15 (Bulbasaur to Beedrill); add the rest.
export const defaultSpawnRules: SpawnRule[] = readDataFile('seeds/default-spawn-rules.json');
