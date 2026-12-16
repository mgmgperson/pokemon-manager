import { readDataFile } from '../../infrastructure/data-files';

interface Pokemon {
    trainerId: number;
    speciesId: number;
    pokemonId: number | null;  // Nullable for cases where it might not be set
    level: number;
    isGigantamax: boolean;
    isMega: boolean;
}

export const defaultPokemon: Pokemon[] = readDataFile('seeds/default-pokemon.json');
