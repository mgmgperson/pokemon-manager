import { readDataFile } from '../../infrastructure/data-files';

interface Region {
    id: number;
    name: string;
    population: number;
}

interface City {
    id: number;
    name: string;
    regionId: number;
    population: number;
    description: string;
    x_coordinate: number; 
    y_coordinate: number; 
}

interface Stadium {
    id: number;
    name: string;
    type: string;
    capacity: number;
    cityId: number;
}

interface RegionNameFrequency {
    id: number;
    regionId: number;
    frequency: number;
    country: string;
    type: 'F' | 'S';  // F for forenames, S for surnames
}

export const defaultRegions: Region[] = readDataFile('seeds/default-regions.json');

export const defaultCities: City[] = readDataFile('seeds/default-cities.json');

export const defaultStadiums: Stadium[] = readDataFile('seeds/default-stadiums.json');

export const defaultNameFrequencies: RegionNameFrequency[] = readDataFile('seeds/default-name-frequencies.json');
