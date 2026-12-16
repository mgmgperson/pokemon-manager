import { readDataFile } from '../../infrastructure/data-files';

//TODO: change to real standard trainers

export interface Trainer {
    id: number;
    fname: string | null;
    lname: string | null;
    regionId: number | null;
    birthdate: string | null;  // ISO 8601 format
    pwtrRating: number | null;
    peakRating: number | null;
    peakRank: number | null;
    activeStatus: boolean;
}

export interface TrainerHometown {
    id: number;
    trainerId: number;
    cityId: number;
}

export interface GymLeader {
    id: number;
    trainerId: number;
    badge: number;
    cityId: number;
    type: string | null;
}

export interface EliteFour {
    id: number;
    trainerId: number;
    regionId: number;
}

export interface Champion {
    id: number;
    trainerId: number;
    regionId: number;
}

export interface GrandChampion {
    id: number;
    trainerId: number;
}

export interface unusedGymData {
    id: number;
    badge: number | null;
    cityId: number;
    type: string | null;
}

export const defaultTrainers: Trainer[] = readDataFile('seeds/default-trainers.json');

export const defaultTrainerHometowns: TrainerHometown[] = readDataFile('seeds/default-trainer-hometowns.json');

export const defaultGymLeaders: GymLeader[] = readDataFile('seeds/default-gym-leaders.json');

export const defaultEliteFour: EliteFour[] = readDataFile('seeds/default-elite-four.json');

export const defaultChampions: Champion[] = readDataFile('seeds/default-champions.json');

export const defaultGrandChampions: GrandChampion[] = readDataFile('seeds/default-grand-champions.json');

