import { allPokemon, PokemonEntity, initPokemon } from '../reference-data/pokemon';
import { allSpecies, PokemonSpecies, initSpecies } from '../reference-data/pokemon-species';
import { Fields } from '../reference-data/enums/fields';
import { Types } from '../reference-data/enums/types';
import { Species } from '../reference-data/enums/pokemon-species';
import { PokemonForms } from '../reference-data/enums/pokemon-form';
import { Pokemon } from '../reference-data/enums/pokemon';
import { RATING_MAP } from '../reference-data/conversions/conversions';
import Decimal from 'decimal.js';

//TODO: caching still seems to be shit


// Ensure Pokémon data is initialized
if (allPokemon.length === 0) {
    initPokemon();
}

// Ensure Pokémon species data is initialized
if (allSpecies.length === 0) {
    initSpecies();
}

// Team size distribution (bell curve approximation)
const TEAM_SIZE_PROBABILITIES = [
    { size: 6, weight: 1 },
    { size: 8, weight: 10 },
    { size: 9, weight: 25 },
    { size: 12, weight: 50 },
    { size: 14, weight: 25 },
    { size: 15, weight: 25 },
    { size: 16, weight: 20 },
    { size: 18, weight: 5 },
    { size: 20, weight: 5 },
    { size: 21, weight: 5 },
    { size: 24, weight: 1 },
];

const MIN_GENERATED_POKEMON_LEVEL = 25;
const MAX_GENERATED_POKEMON_LEVEL = 99;
const LEVEL_BASE_INTERCEPT = 30;
const LEVEL_RATING_MULTIPLIER = 0.65;
const LEVEL_VARIATION = 10;
const ACE_LEVEL_BONUS_MINIMUM = 10;
const ACE_LEVEL_BONUS_MAXIMUM = 15;

/**
 * Cache structure for pre-calculated Pokemon weights
 */
interface PokemonWeightData {
    pokemonId: number;
    baseWeight: number;
    neutralViability: number;
    bst: number;
    fieldViabilities: Map<Fields, number>;
}

interface PokemonWeightCache {
    weights: Map<number, PokemonWeightData>;
}

export interface GeneratedTeamPokemon {
    species_id: number;
    pokemon_id: number;
    name: string;
    level: number;
    types: Types[];
    is_mega: boolean;
    is_gigantamax: boolean;
}

export interface PokemonTeamGenerationOptions {
  teamSize?: number;
  excludedSpeciesIds?: readonly number[];
  uniqueSpecies?: boolean;
  strictGenerationPreferences?: boolean;
  generationPreferenceChance?: number;
  defaultFormsOnly?: boolean;
  specialSlots?: readonly PokemonGenerationSlot[];
  /** Dice to roll instead of Math.random, so the same dice give the same team. */
  random?: () => number;
}

export interface PokemonGenerationSlot {
  rarity: 'normal' | 'legendary' | 'mythical';
  mega: boolean;
  gmax: boolean;
}

function supportsSpecialForm(pokemon: PokemonEntity, kind: 'MEGA' | 'GMAX'): boolean {
  if (!pokemon.isDefault) return false;
  const species = allSpecies.find((candidate) => candidate.id === pokemon.species);
  return species?.varieties.some((id) => (Pokemon[id] ?? '').includes(`_${kind}`)) ?? false;
}

/**
 * Build a cache of Pokemon weights to avoid repeated viability calculations
 */
function buildPokemonWeightCache(): PokemonWeightCache {
    // console.log('buildPokemonWeightCache: building Pokemon weight cache...');
    const weights = new Map<number, PokemonWeightData>();
    
    for (const pokemon of allPokemon) {
        const viabilityRatings = pokemon.getViabilityRatings();
        const neutralViability = viabilityRatings[Fields.NEUTRAL]?.toNumber() || 0;
        const bst = pokemon.getBaseStatTotal();
        
        // Pre-calculate base weight
        let baseWeight = 0.5;
        
        if (neutralViability < 30) {
            baseWeight += 0.5 + (neutralViability / 60);
        } else if (neutralViability < 60) {
            baseWeight += 1.0 + (neutralViability / 60);
        } else if (neutralViability < 80) {
            baseWeight += 0.75 + (neutralViability / 80);
        } else {
            baseWeight += 0.5 + (neutralViability / 120);
        }
        
        // BST factor
        if (bst < 400) {
            baseWeight += 0.2;
        } else if (bst > 600) {
            baseWeight += 0.05;
        } else {
            baseWeight += 0.1;
        }
        
        // Store field viabilities
        const fieldViabilities = new Map<Fields, number>();
        for (const field in viabilityRatings) {
            const fieldEnum = parseInt(field) as Fields;
            if (!isNaN(fieldEnum)) {
                fieldViabilities.set(fieldEnum, viabilityRatings[fieldEnum]?.toNumber() || 0);
            }
        }
        
        weights.set(pokemon.id, {
            pokemonId: pokemon.id,
            baseWeight,
            neutralViability,
            bst,
            fieldViabilities
        });
    }
    // console.log(`buildPokemonWeightCache: built cache for ${weights.size} Pokémon`);
    return { weights };
}

// Global cache - initialized on first use
let globalPokemonWeightCache: PokemonWeightCache | null = null;

function ensurePokemonWeightCache(): PokemonWeightCache {
    if (!globalPokemonWeightCache) {
        // console.log('ensurePokemonWeightCache: cache missing, building now');
        globalPokemonWeightCache = buildPokemonWeightCache();
    } else {
        // indicate that code is using the existing cache
        // console.log('ensurePokemonWeightCache: cache hit');
    }
    return globalPokemonWeightCache;
}

/**
 * Determines what kind of special Pokémon (if any) to add to a team
 * based on the trainer's rating and position in the team
 */
function determinePokemonRarity(overallRating: number, position: number, teamSize: number, random: () => number): 'normal' | 'legendary' | 'mythical' {
    // For weaker trainers, always use normal Pokémon
    if (overallRating < 75) {
        return 'normal';
    }
    
    // For very top trainers, decide based on position in team
    if (overallRating >= 90) {
        // Potentially allow one legendary as an ace for top trainers
        if (position === 0 && random() < 0.4) {
            return 'legendary';
        }
        // Potentially allow mythical for extremely top trainers in special positions
        if (overallRating >= 95 && position === teamSize - 1 && random() < 0.25) {
            return 'mythical';
        }
        // Allow another legendary potentially, but very rare
        if (position === Math.floor(teamSize / 2) && random() < 0.15) {
            return 'legendary';
        }
    }
    // For strong trainers, maybe allow one legendary
    else if (overallRating >= 80) {
        // Maybe allow one legendary as an ace
        if (position === 0 && random() < 0.2) {
            return 'legendary';
        }
    }
    
    // Default to normal Pokémon
    return 'normal';
}

/**
 * Generate a random Pokémon team based on trainer's overall rating
 * 
 * @param overallRating Trainer's overall rating (0-99)
 * @param typePreferences Optional array of preferred Pokémon types
 * @param generationPreferences Optional array of preferred Pokémon generations
 * @param fieldPreferences Optional array of preferred battle fields
 * @returns Array of Pokémon with their details
 */
export function generatePokemonTeam(
    overallRating: number,
    typePreferences?: Types[],
    generationPreferences?: number[],
    fieldPreferences?: Fields[],
    options: PokemonTeamGenerationOptions = {}
): GeneratedTeamPokemon[] {
    const random = options.random ?? Math.random;
    const generationPreferenceChance = options.generationPreferenceChance === undefined ? 0.9 : options.generationPreferenceChance;
    if (!Number.isFinite(generationPreferenceChance) || generationPreferenceChance < 0 || generationPreferenceChance > 1) {
        throw new Error('generationPreferenceChance must be finite and between 0 and 1');
    }
    // Ensure weight cache is built
    ensurePokemonWeightCache();
    
    // Determine team size using bell curve distribution
    const teamSize = options.teamSize ?? generatePokemonTeamSize(undefined, undefined, random);
    const slots = options.specialSlots;
    if (slots && (slots.length !== teamSize || slots.some((slot) => (
        !['normal', 'legendary', 'mythical'].includes(slot.rarity)
        || typeof slot.mega !== 'boolean' || typeof slot.gmax !== 'boolean'
        || (slot.mega && slot.gmax) || (slot.rarity !== 'normal' && (slot.mega || slot.gmax))
    )))) throw new Error('Special roster slots must match team size and use compatible rarity/form choices');
    
    const teamLevelBaseline = calculateTeamLevelBaseline(overallRating);
    
    // Get eligible fully evolved Pokémon
    const excludedSpeciesIds = new Set(options.excludedSpeciesIds ?? []);
    let eligiblePokemon = filterEligiblePokemon(typePreferences, generationPreferences, fieldPreferences)
        .filter((pokemon) => !excludedSpeciesIds.has(pokemon.species));

    if (options.strictGenerationPreferences && generationPreferences && generationPreferences.length > 0) {
        eligiblePokemon = eligiblePokemon.filter((pokemon) => {
            const species = allSpecies.find((candidate) => candidate.id === pokemon.species);
            return species !== undefined && generationPreferences.includes(species.generation);
        });
    }
    if (options.defaultFormsOnly) {
        eligiblePokemon = eligiblePokemon.filter((pokemon) => pokemon.isDefault);
    }
    if (slots) {
        eligiblePokemon = eligiblePokemon.filter((pokemon) => !/_(MEGA(?:_|$)|GMAX$)/.test(Pokemon[pokemon.id] ?? ''));
    }
    
    // We'll apply type/generation preferences at each selection step (in the loop below),
    // instead of filtering the entire pool upfront
    
    // Population proposals provide reviewed slots; other callers retain rating-based gates.
    const canUseMega = slots ? slots.some((slot) => slot.mega) : overallRating >= 80;
    const canUseGmax = slots ? slots.some((slot) => slot.gmax) : overallRating >= 83;
    
    // Count for special Pokémon
    let megaCount = 0;
    let gmaxCount = 0;
    let legendaryCount = 0;
    let mythicalCount = 0;
    
    // Explicit slots override only this call's legacy caps.
    const maxMega = slots ? slots.filter((slot) => slot.mega).length : (overallRating >= 90 ? 1 : 0);
    // Gigantamax slightly more accessible than Mega but still restricted
    const maxGmax = slots ? slots.filter((slot) => slot.gmax).length : (overallRating >= 95 ? 2 : (overallRating >= 87 ? 1 : 0));
    const maxLegendary = slots ? slots.filter((slot) => slot.rarity === 'legendary').length : (overallRating >= 90 ? 2 : (overallRating >= 80 ? 1 : 0));
    const maxMythical = slots ? slots.filter((slot) => slot.rarity === 'mythical').length : (overallRating >= 95 ? 1 : 0);
    
    // Generate the team
    const team: GeneratedTeamPokemon[] = [];
    
    for (let i = 0; i < teamSize; i++) {
        // Determine what kind of Pokémon to add based on trainer rating and position
        const slot = slots?.[i];
        let pokemonRarity = slot?.rarity ?? determinePokemonRarity(overallRating, i, teamSize, random);
        
        // Get species info for all eligible Pokémon
        const eligibleSpecies = eligiblePokemon.map(p => {
            const species = allSpecies.find(s => s.id === p.species);
            return { pokemon: p, species };
        }).filter(item => item.species !== undefined);
        
        let currentEligible: PokemonEntity[] = [];
        
        // Filter based on rarity
        if (pokemonRarity === 'legendary' && legendaryCount < maxLegendary) {
            // Only include legendaries
            currentEligible = eligibleSpecies
                .filter(item => item.species!.isLegendary && !item.species!.isMythical)
                .map(item => item.pokemon);
            
            if (currentEligible.length === 0) {
                if (slot) throw new Error('No eligible Legendary Pokemon remain for the requested roster');
                // If no legendaries match our criteria, fall back to normal
                pokemonRarity = 'normal';
            }
        } else if (pokemonRarity === 'mythical' && mythicalCount < maxMythical) {
            // Only include mythicals
            currentEligible = eligibleSpecies
                .filter(item => item.species!.isMythical)
                .map(item => item.pokemon);
            
            if (currentEligible.length === 0) {
                if (slot) throw new Error('No eligible Mythical Pokemon remain for the requested roster');
                // If no mythicals match our criteria, fall back to normal
                pokemonRarity = 'normal';
            }
        }
        
        // Handle normal Pokémon and fallback cases
        if (pokemonRarity === 'normal' || currentEligible.length === 0) {
            // Filter out legendaries and mythicals for normal selection
            currentEligible = eligibleSpecies
                .filter(item => !item.species!.isLegendary && !item.species!.isMythical)
                .map(item => item.pokemon);
        }
        
        if (slot?.mega) currentEligible = currentEligible.filter((pokemon) => supportsSpecialForm(pokemon, 'MEGA'));
        if (slot?.gmax) currentEligible = currentEligible.filter((pokemon) => supportsSpecialForm(pokemon, 'GMAX'));
        if (slot && currentEligible.length === 0) throw new Error('The requested roster has exhausted its eligible species/form pool');

        // Avoid empty list
        if (currentEligible.length === 0) {
            currentEligible = eligiblePokemon;
        }
        
        // Apply type preferences probabilistically 
        // ~75% chance to select a Pokémon that matches type preferences if they exist
        let preferredByType: PokemonEntity[] = [];
        if (typePreferences && typePreferences.length > 0 && random() < 0.75) {
            preferredByType = currentEligible.filter(pokemon => 
                pokemon.types.some(type => typePreferences.includes(type))
            );
            
            // If we found type matches, use them for selection
            if (preferredByType.length > 0) {
                currentEligible = preferredByType;
            }
        }
        
        // Apply generation preferences probabilistically
        // The per-call attempt rate defaults to the existing 90% behavior.
        let preferredByGeneration: PokemonEntity[] = [];
        if (generationPreferences && generationPreferences.length > 0 && random() < generationPreferenceChance) {
            preferredByGeneration = currentEligible.filter(pokemon => {
                const species = allSpecies.find(s => s.id === pokemon.species);
                return species && generationPreferences.includes(species.generation);
            });
            
            // If we found generation matches, use them for selection
            if (preferredByGeneration.length > 0) {
                currentEligible = preferredByGeneration;
            }
        }
        
        // Weighted selection with cache
        const pokemon = selectPokemon(currentEligible, fieldPreferences, team, globalPokemonWeightCache!, random);
        
        if (pokemon) {
            // Remove selected Pokémon from eligible pool to avoid duplicates
            eligiblePokemon = eligiblePokemon.filter((candidate) => (
                options.uniqueSpecies
                    ? candidate.species !== pokemon.species
                    : candidate.id !== pokemon.id
            ));
            
            const level = calculatePokemonLevel(teamLevelBaseline, i === 0, random);
            
            // Get species info
            const species = allSpecies.find(s => s.id === pokemon.species);
            
            // Determine if this is a special Pokémon
            let isMega = false;
            
            // Check if this Pokémon can have a Gigantamax form
            const speciesName = pokemon.name.toUpperCase().replace(/[^A-Z0-9]/g, '_');
            const hasGmaxForm = slot ? supportsSpecialForm(pokemon, 'GMAX') : species?.varieties?.some(pokemonId => {
                // Look for form names like "CHARIZARD_GMAX"
                const formName = Pokemon[pokemonId];
                return typeof formName === 'string' && formName.includes(' GMAX');
            });

            const hasMegaForm = slot ? supportsSpecialForm(pokemon, 'MEGA') : species?.varieties?.some(pokemonId => {
                // Look for form names like "CHARIZARD_Mega"
                const formName = Pokemon[pokemonId];
                return typeof formName === 'string' && formName.includes(' MEGA');
            });
            
            let isGigantamax = false;
            
            // Supplied slots bypass strength gates without changing legacy randomization.
            if (slot) {
                isMega = slot.mega;
                isGigantamax = slot.gmax;
                megaCount += Number(isMega);
                gmaxCount += Number(isGigantamax);
            } else if (canUseMega && megaCount < maxMega &&
                pokemonRarity === 'normal' && hasMegaForm &&
                random() < 0.5) { // 50% chance to use mega slot if available
                isMega = true;
                megaCount++;
            }
            // Check for Gigantamax eligibility - only if not already mega
            // Gigantamax should be used on normal Pokémon, preferably later in the team
            else if (!isMega && canUseGmax && gmaxCount < maxGmax && hasGmaxForm && 
                     pokemonRarity === 'normal' &&
                     // Position Gigantamax Pokémon strategically in the team
                     // For higher-rated trainers, place Gigantamax in more important positions
                     ((overallRating >= 90 && i === Math.floor(teamSize * 0.25)) || // ~25% through the team for top trainers
                      (overallRating < 90 && i >= Math.floor(teamSize * 0.6))) && // Later in team for others
                     random() < (overallRating >= 90 ? 0.5 : 0.3)) { // Higher chance for top trainers
                isGigantamax = true;
                gmaxCount++;
            }
            
            // Update special counts
            if (species?.isLegendary) legendaryCount++;
            if (species?.isMythical) mythicalCount++;
            
            // Detect MEGA / GMAX from the returned name and prefer base form when inserting
            const nameUpper = (pokemon.name || '').toUpperCase();
            const detectedMega = /\bMEGA\b|_MEGA$/i.test(nameUpper) || nameUpper.includes(' MEGA') || nameUpper.endsWith('MEGA');
            const detectedGmax = /GMAX|G-MAX|GIGANTAMAX/i.test(nameUpper) || nameUpper.includes(' GMAX') || nameUpper.includes(' G-MAX') || nameUpper.includes(' GIGANTAMAX');

            // Final flags combine generator logic and detection, BUT detection must respect
            // availability, rating limits and current counts — do NOT allow detected special
            // forms to bypass `canUse*` or `max*` limits.
            let finalIsMega = !!isMega;
            let finalIsGmax = !!isGigantamax;

            if (!finalIsMega && detectedMega && hasMegaForm && canUseMega && megaCount < maxMega && pokemonRarity === 'normal') {
                finalIsMega = true;
                megaCount++;
            }

            if (!finalIsGmax && detectedGmax && hasGmaxForm && canUseGmax && gmaxCount < maxGmax && pokemonRarity === 'normal') {
                finalIsGmax = true;
                gmaxCount++;
            }

            // Default to the selected form's species/pokemon id/name/types
            let outSpeciesId = pokemon.species;
            let outPokemonId = pokemon.id;
            let outName = pokemon.name;
            let outTypes = pokemon.types;

            // If the selected entity is a Mega or G-Max (by name), prefer the base species & base form id
            if (finalIsMega || finalIsGmax || detectedMega || detectedGmax) {
                // find the species entry and pick its canonical variety (first element)
                const speciesEntry = typeof allSpecies !== 'undefined' ? allSpecies.find(s => s.id === pokemon.species) : undefined;
                if (speciesEntry && Array.isArray(speciesEntry.varieties) && speciesEntry.varieties.length > 0) {
                    outPokemonId = speciesEntry.varieties[0];
                    outSpeciesId = speciesEntry.id;
                    outName = speciesEntry.name;

                    // try to fetch base entity to get base types
                    const baseEntity = typeof allPokemon !== 'undefined' ? allPokemon.find(p => p.id === outPokemonId) : undefined;
                    if (baseEntity) {
                        outTypes = baseEntity.types;
                        if (slots) outName = baseEntity.name;
                    }
                } else {
                    // fallback: if no species entry, try to heuristically strip Mega/Gmax suffix
                    outName = outName.replace(/\s+MEGA$/i, '').replace(/\s+GMAX$/i, '').replace(/\s+G-MAX$/i, '').replace(/\s+GIGANTAMAX$/i, '');
                }
            }

            team.push({
                species_id: outSpeciesId,
                pokemon_id: outPokemonId,
                name: outName,
                level: level,
                types: outTypes,
                is_mega: finalIsMega,
                is_gigantamax: finalIsGmax
            });
        }
    }
    
    return team;
}

/**
 * Determine team size using weighted random selection
 */
export function generatePokemonTeamSize(minimum = 6, maximum = 24, random: () => number = Math.random): number {
    const choices = TEAM_SIZE_PROBABILITIES.filter((entry) => entry.size >= minimum && entry.size <= maximum);
    if (choices.length === 0) throw new Error('No existing weighted roster sizes fit the requested range');
    const totalWeight = choices.reduce((sum, entry) => sum + entry.weight, 0);
    let roll = random() * totalWeight;
    
    for (const entry of choices) {
        if (roll < entry.weight) {
            return entry.size;
        }
        roll -= entry.weight;
    }
    
    return 12; // Default fallback
}

function calculateTeamLevelBaseline(overallRating: number): number {
    const normalizedRating = Number.isFinite(overallRating)
        ? Math.max(0, Math.min(99, overallRating))
        : 0;
    const baseline = LEVEL_BASE_INTERCEPT + normalizedRating * LEVEL_RATING_MULTIPLIER;
    return Math.max(MIN_GENERATED_POKEMON_LEVEL, Math.min(MAX_GENERATED_POKEMON_LEVEL, baseline));
}

function calculatePokemonLevel(teamLevelBaseline: number, isAce: boolean, random: () => number): number {
    const centeredVariation = Math.round((random() + random() - 1) * LEVEL_VARIATION);
    const aceBonus = isAce
        ? Math.floor(random() * (ACE_LEVEL_BONUS_MAXIMUM - ACE_LEVEL_BONUS_MINIMUM + 1))
            + ACE_LEVEL_BONUS_MINIMUM
        : 0;
    const level = Math.round(teamLevelBaseline) + centeredVariation + aceBonus;
    return Math.max(MIN_GENERATED_POKEMON_LEVEL, Math.min(MAX_GENERATED_POKEMON_LEVEL, level));
}

/** The level an ordinary Pokemon of a trainer this good has. */
export const generatePokemonLevel = (overallRating: number, random: () => number): number =>
    calculatePokemonLevel(calculateTeamLevelBaseline(overallRating), false, random);

/**
 * Filter eligible Pokémon based on preferences
 */
function filterEligiblePokemon(
    typePreferences?: Types[],
    generationPreferences?: number[],
    fieldPreferences?: Fields[]
): PokemonEntity[] {
    // Start with all available Pokémon
    let allEligible = [...allPokemon];
    
    // Filter to only include fully evolved Pokémon 
    const fullyEvolved = filterOnlyFullyEvolvedPokemon(allEligible);
    
    // Use fully evolved Pokémon if we have enough
    if (fullyEvolved.length >= 30) { // Ensure we have enough variety
        allEligible = fullyEvolved;
    }
    
    return allEligible;
}

/**
 * Filter the Pokémon list to only include fully evolved Pokémon
 */
function filterOnlyFullyEvolvedPokemon(pokemonList: PokemonEntity[]): PokemonEntity[] {
    // Get all species that don't have any further evolutions
    // A species is fully evolved if no other species evolves from it
    const allSpeciesIds = new Set(allSpecies.map(s => s.id));
    const evolvesFromMap = new Map<Species, Species[]>();
    
    // Create a map of which species evolve from which
    allSpecies.forEach(species => {
        if (species.evolvesFrom !== null) {
            if (!evolvesFromMap.has(species.evolvesFrom)) {
                evolvesFromMap.set(species.evolvesFrom, []);
            }
            evolvesFromMap.get(species.evolvesFrom)!.push(species.id);
        }
    });
    
    // A species is fully evolved if no other species evolves from it
    const fullyEvolvedSpecies = new Set<Species>();
    
    allSpeciesIds.forEach(speciesId => {
        if (!evolvesFromMap.has(speciesId)) {
            fullyEvolvedSpecies.add(speciesId);
        }
    });
    
    // Special case: Some Pokémon don't evolve at all but are still considered "fully evolved"
    // For example: Tauros, Kangaskhan, Farfetch'd, etc.
    allSpecies.forEach(species => {
        if (species.evolvesFrom === null && !evolvesFromMap.has(species.id)) {
            fullyEvolvedSpecies.add(species.id);
        }
    });
    
    // Filter the original list to only include fully evolved Pokémon
    return pokemonList.filter(pokemon => {
        return fullyEvolvedSpecies.has(pokemon.species);
    });
}

/**
 * Prioritize Pokémon by evolution stage
 */
function prioritizeByEvolutionStage(pokemon: PokemonEntity[]): PokemonEntity[] {
    return pokemon.sort((a, b) => {
        // Find evolution stage by checking if this species evolves from something
        const speciesA = allSpecies.find(s => s.id === a.species);
        const speciesB = allSpecies.find(s => s.id === b.species);

        // Check if species exists
        if (!speciesA || !speciesB) return 0;
        
        const stageA = getEvolutionStage(speciesA);
        const stageB = getEvolutionStage(speciesB);
        
        // Higher evolution stage first
        if (stageB !== stageA) {
            return stageB - stageA;
        }
        
        // If same evolution stage, sort by base stat total
        return b.getBaseStatTotal() - a.getBaseStatTotal();
    });
}

/**
 * Get the evolution stage of a Pokémon species
 */
function getEvolutionStage(species: PokemonSpecies): number {
    let currentSpecies: PokemonSpecies | null = species;
    let stage = 1;
    
    // Follow the evolution chain backward to count stages
    while (currentSpecies && currentSpecies.evolvesFrom !== null) {
        stage++;
        currentSpecies = allSpecies.find(s => s.id === currentSpecies!.evolvesFrom) || null;
    }
    
    return stage;
}

/**
 * Select a Pokémon based on field preferences and team composition
 * Uses pre-calculated weight cache for performance
 */
function selectPokemon(
    eligiblePokemon: PokemonEntity[], 
    fieldPreferences?: Fields[],
    currentTeam: GeneratedTeamPokemon[] = [],
    cache?: PokemonWeightCache,
    random: () => number = Math.random
): PokemonEntity {
    if (eligiblePokemon.length === 0) {
        // Fallback to all Pokémon if none are eligible
        eligiblePokemon = [...allPokemon];
    }

    // Use cached weights for performance; track usage counts to log hits/misses
    let cacheHitCount = 0;
    const weightedPokemon = eligiblePokemon.map(pokemon => {
        let weight: number;
        
        if (cache?.weights.has(pokemon.id)) {
            cacheHitCount++;
            // Use cached base weight
            const cached = cache.weights.get(pokemon.id)!;
            weight = cached.baseWeight;
            
            // If field preferences are provided, add bonus from cached field viabilities
            if (fieldPreferences && fieldPreferences.length > 0) {
                fieldPreferences.forEach(field => {
                    if (field !== Fields.NEUTRAL) {
                        const fieldViability = cached.fieldViabilities.get(field) || 0;
                        weight += fieldViability / 150; // Small boost for field preference
                    }
                });
            }
        } else {
            // Fallback to calculating weight (shouldn't happen if cache is built)
            const viabilityRatings = pokemon.getViabilityRatings();
            const neutralFieldViability = viabilityRatings[Fields.NEUTRAL] || new Decimal(0);
            const viabilityScore = neutralFieldViability.toNumber();
            weight = 0.5;
            if (viabilityScore < 30) {
                weight += 0.5 + (viabilityScore / 60);
            } else if (viabilityScore < 60) {
                weight += 1.0 + (viabilityScore / 60);
            } else if (viabilityScore < 80) {
                weight += 0.75 + (viabilityScore / 80);
            } else {
                weight += 0.5 + (viabilityScore / 120);
            }
            
            if (fieldPreferences && fieldPreferences.length > 0) {
                fieldPreferences.forEach(field => {
                    if (field !== Fields.NEUTRAL && viabilityRatings[field]) {
                        weight += viabilityRatings[field].toNumber() / 150;
                    }
                });
            }
            
            const bst = pokemon.getBaseStatTotal();
            if (bst < 400) {
                weight += 0.2;
            } else if (bst > 600) {
                weight += 0.05;
            } else {
                weight += 0.1;
            }
        }
        
        return { item: pokemon, weight };
    });

    if (cache) {
        // console.log(`selectPokemon: cache provided — used cache for ${cacheHitCount}/${eligiblePokemon.length} entries`);
    } else {
        // console.log('selectPokemon: no cache provided; using calculated weights');
    }
    
    // Select Pokémon using weighted random selection
    return weightedRandomSelection(weightedPokemon, random);
}

/**
 * Perform weighted random selection
 */
function weightedRandomSelection<T>(items: { item: T, weight: number }[], random: () => number): T {
    const totalWeight = items.reduce((sum, item) => sum + item.weight, 0);
    let roll = random() * totalWeight;
    
    for (const item of items) {
        if (roll < item.weight) {
            return item.item;
        }
        roll -= item.weight;
    }
    
    // Fallback
    return items[0].item;
}

/**
 * Convert PWTR rating to overall rating (0-99)
 */
export function convertPWTRToOverallRating(pwtrRating: number): number {
    // Use RATING_MAP to convert PWTR rating to overall rating
    for (let i = 0; i < RATING_MAP.length; i++) {
        if (pwtrRating >= RATING_MAP[i][0]) {
            // If exact match, return the corresponding rating
            if (pwtrRating === RATING_MAP[i][0]) {
                return RATING_MAP[i][1];
            }
            
            // If we're at the highest rating, return it
            if (i === 0) {
                return RATING_MAP[0][1];
            }
            
            // Otherwise, interpolate between the two nearest ratings
            const [higherPwtr, higherRating] = RATING_MAP[i - 1];
            const [lowerPwtr, lowerRating] = RATING_MAP[i];
            const ratio = (pwtrRating - lowerPwtr) / (higherPwtr - lowerPwtr);
            return Math.round(lowerRating + ratio * (higherRating - lowerRating));
        }
    }
    
    // If lower than the lowest rating, return the lowest rating
    return RATING_MAP[RATING_MAP.length - 1][1];
}
