import fs from "fs";
import path from "path";
import axios from "axios";
import { Pokemon } from "../../reference-data/enums/pokemon";
import { Species } from "../../reference-data/enums/pokemon-species";
import { Abilities } from "../../reference-data/enums/abilities";
import { Types } from "../../reference-data/enums/types";
import { Stat } from "../../reference-data/enums/stat";
import { PokemonForms } from "../../reference-data/enums/pokemon-form";
import { Fields } from "../../reference-data/enums/fields";
import { Decimal128 } from "mongodb";
import { viabilityRatings } from "../../reference-data/texts/viabilityTexts";

const OUTPUT_FILE = path.join(__dirname, "./pokemonInit.txt");
const POKEAPI_BASE_URL = "https://pokeapi.co/api/v2/pokemon/";

/** Capitalize the first letter of a name and any letter after a dash */
function formatPokemonName(name: string): string {
    return name
        .split("-")
        .map(word => word.charAt(0).toUpperCase() + word.slice(1))
        .join(" ");
}

/** Map API ability name to Abilities enum */
function mapAbility(abilityName: string): string {
    return `Abilities.${abilityName.toUpperCase().replace(/-/g, "_")}`;
}

/** Map API type name to Types enum */
function mapType(typeName: string): string {
    return `Types.${typeName.toUpperCase().replace(/-/g, "_")}`;
}

/** Map API stat name to Stat enum */
function mapStat(statName: string): keyof typeof Stat | null {
    const statMap: Record<string, keyof typeof Stat> = {
        "hp": "HP",
        "attack": "ATK",
        "defense": "DEF",
        "special-attack": "SPATK",
        "special-defense": "SPDEF",
        "speed": "SPE",
    };
    return statMap[statName] || null;
}

/** Fetches Pokémon data and formats it for the init function */
async function fetchPokemonData(pokemonId: number): Promise<string> {
    try {
        const response = await axios.get(`${POKEAPI_BASE_URL}${pokemonId}`);
        const data = response.data;

        const pokemonEnum = data.name.toUpperCase().replace(/-/g, "_");
        const formattedName = formatPokemonName(data.name);

        const speciesEnum = data.species.name.toUpperCase().replace(/-/g, "_");
        const baseExperience = data.base_experience ?? 0;

        const abilities = data.abilities.map((entry: any) => mapAbility(entry.ability.name)).join(", ");
        const types = data.types.map((entry: any) => mapType(entry.type.name)).join(", ");

        // Extract stats
        let baseHP = 0, baseATK = 0, baseDEF = 0, baseSPATK = 0, baseSPDEF = 0, baseSPE = 0;
        for (const statEntry of data.stats) {
            const statKey = mapStat(statEntry.stat.name);
            if (statKey) {
                switch (statKey) {
                    case "HP": baseHP = statEntry.base_stat; break;
                    case "ATK": baseATK = statEntry.base_stat; break;
                    case "DEF": baseDEF = statEntry.base_stat; break;
                    case "SPATK": baseSPATK = statEntry.base_stat; break;
                    case "SPDEF": baseSPDEF = statEntry.base_stat; break;
                    case "SPE": baseSPE = statEntry.base_stat; break;
                }
            }
        }

        const forms = data.forms.map((form: any) => `PokemonForms.${form.name.toUpperCase().replace(/-/g, "_")}`).join(", ");
        const height = data.height;
        const weight = data.weight;
        const isDefault = data.is_default;


        return `    allPokemon.push(new PokemonEntity(Pokemon.${pokemonEnum}, Species.${speciesEnum}, "${formattedName}", ${baseExperience}, [${abilities}], [${types}], ${baseHP}, ${baseATK}, ${baseDEF}, ${baseSPATK}, ${baseSPDEF}, ${baseSPE}, [${forms}], ${height}, ${weight}, ${isDefault}));`;
    } catch (error) {
        console.error(`Error fetching Pokémon ID ${pokemonId}:`, error);
        return "";
    }
}

/** Main function to generate initPokemon() */
async function generatePokemonInitFile() {
    let content = `import { Pokemon } from "../enums/pokemon";\nimport { Species } from "../enums/pokemon-species";\nimport { Abilities } from "../enums/abilities";\nimport { Types } from "../enums/types";\nimport { Stat } from "../enums/stat";\nimport { PokemonForms } from "../enums/pokemon-form";\nimport { Fields } from "../enums/fields";\nimport { Decimal128 } from "mongodb";\nimport { viabilityRatings } from "../texts/viabilityTexts";\nimport { PokemonEntity, allPokemon } from "../pokemon-entity";\n\nexport function initPokemon() {\n`;

    for (const [key, pokemonId] of Object.entries(Pokemon)) {
        if (isNaN(Number(key))) { // Ignore numerical keys
            console.log(`Fetching data for Pokémon: ${key} (ID: ${pokemonId})...`);
            const pokemonEntry = await fetchPokemonData(Number(pokemonId));
            if (pokemonEntry) {
                content += `${pokemonEntry}\n`;
            }
        }
    }

    content += `}\n`;

    fs.writeFileSync(OUTPUT_FILE, content);
    console.log(`✅ Pokémon initialization data saved to ${OUTPUT_FILE}`);
}

// Run the script
generatePokemonInitFile();
