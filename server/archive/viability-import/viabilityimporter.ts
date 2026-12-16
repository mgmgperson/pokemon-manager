import { MongoClient, Decimal128 } from "mongodb";
import fs from "fs";
import path from "path";
import { Pokemon } from "../../reference-data/enums/pokemon";
import { Fields } from "../../reference-data/enums/fields";

const OUTPUT_FILE = path.join(__dirname, "../../reference-data/texts/viabilityTexts.ts");
const MONGO_URI = "mongodb://localhost:27017";
const DB_NAME = "Pokenotes";

/** Manual field name adjustments */
const fieldMappings: Record<string, Fields> = {
    watersurfaceFieldRating: Fields.WATER_SURFACE,
    draconiddenFieldRating: Fields.DRACONID_DEN,
    darkcavernFieldRating: Fields.DARK_CAVERN,
    concertvenueFieldRating: Fields.CONCERT_VENUE,
    crystalcavernFieldRating: Fields.CRYSTAL_CAVERN,
    flowergardenFieldRating: Fields.FLOWER_GARDEN,
    bewitchedwoodsFieldRating: Fields.BEWITCHED_WOODS,
    murkwatersurfaceFieldRating: Fields.MURKWATER_SURFACE,
    frozendimensionalFieldRating: Fields.FROZEN_DIMENSIONAL,
    valleyofwindsFieldRating: Fields.VALLEY_OF_WINDS,
    losthotelFieldRating: Fields.LOST_HOTEL,
    ashenbeachFieldRating: Fields.ASHEN_BEACH,
    starlightarenaFieldRating: Fields.STARLIGHT_ARENA,
    snowymountainFieldRating: Fields.SNOWY_MOUNTAIN,
    bigtopFieldRating: Fields.BIG_TOP,
    backalleyFieldRating: Fields.BACK_ALLEY,
    deepearthFieldRating: Fields.DEEP_EARTH,
    newworldFieldRating: Fields.NEW_WORLD,
};

/** Special cases where underscores should be removed entirely */
const specialCasePokemon: Set<string> = new Set([
    "NIDORAN_F", "NIDORAN_M", "MR_MIME", "HO_OH", "MIME_JR",
    "TYPE_NULL", "JANGMO_O", "HAKAMO_O", "KOMMO_O", "TAPU_KOKO",
    "TAPU_LELE", "TAPU_BULU", "TAPU_FINI", "MR_RIME", "GREAT_TUSK",
    "SCREAM_TAIL", "BRUTE_BONNET", "FLUTTER_MANE", "SLITHER_WING",
    "SANDY_SHOCKS", "IRON_TREADS", "IRON_BUNDLE", "IRON_HANDS",
    "IRON_JUGULIS", "IRON_MOTH", "IRON_THORNS", "WO_CHIEN",
    "CHIEN_PAO", "TING_LU", "CHI_YU", "ROARING_MOON", "IRON_VALIANT",
    "WALKING_WAKE", "IRON_LEAVES", "GOUGING_FIRE", "RAGING_BOLT",
    "IRON_BOULDER", "IRON_CROWN", "KOMMO_O_TOTEM", "MR_MIME_GALAR"
]);

/** Converts a Pokémon enum to a MongoDB species name */
function pokemonEnumToMongo(pokemonEnum: string): string {
    if (pokemonEnum.endsWith('_MEGA')) {
        const baseName = pokemonEnum.split('_')[0];
        return baseName.toLowerCase() + 'mega';
    } else if (pokemonEnum.endsWith('_GMAX')) {
        const baseName = pokemonEnum.split('_')[0];
        return baseName.toLowerCase() + 'gmax';
    } else if (specialCasePokemon.has(pokemonEnum)) {
        return pokemonEnum.toLowerCase().replace(/_/g, ""); // Join words together
    }
    return pokemonEnum.toLowerCase().replace(/_/g, "_");
}

/** Converts field name from database format to Fields enum key */
function mapFieldName(field: string): string | null {
    if (fieldMappings[field]) return Fields[fieldMappings[field]];

    // Auto-format field names if they aren’t manually mapped
    const formattedField = field
        .replace(/FieldRating$/, "") // Remove FieldRating suffix
        .replace(/([A-Z])/g, "_$1") // Insert underscores before capital letters
        .toUpperCase() // Convert to uppercase
        .replace(/^_/, ""); // Remove leading underscore if added

    return formattedField in Fields ? formattedField : null;
}

/** Find the best matching Pokémon in MongoDB */
function findBestMatchingPokemon(pokemonEnum: string, viabilityMap: Record<string, any>): string | null {
    let nameVariant = pokemonEnumToMongo(pokemonEnum);
    while (nameVariant.includes("_")) {
        if (viabilityMap[nameVariant]) return nameVariant;
        nameVariant = nameVariant.slice(0, nameVariant.lastIndexOf("_"));
    }
    return viabilityMap[nameVariant] ? nameVariant : null;
}

async function fetchViabilityData() {
    const client = new MongoClient(MONGO_URI);
    await client.connect();
    const db = client.db(DB_NAME);
    const collection = db.collection("viability");

    // Fetch all documents from MongoDB
    const viabilityEntries = await collection.find().toArray();
    const viabilityMap: Record<string, any> = {};

    // Create a map for easier lookups by Pokémon name
    for (const entry of viabilityEntries) {
        const speciesName = entry.species.toLowerCase();
        viabilityMap[speciesName] = entry;
    }

    let content = `import { Pokemon } from "../enums/pokemon";\nimport { Fields } from "../enums/fields";\nimport { Decimal128 } from "mongodb";\n\nexport const viabilityRatings: Record<Pokemon, Record<Fields, Decimal128>> = {\n`;

    const missingPokemon: string[] = [];
    const missingFields: string[] = [];

    // Loop through all Pokémon in the enum
    for (const [pokemonEnum, pokemonId] of Object.entries(Pokemon)) {
        if (!isNaN(Number(pokemonEnum))) continue; // Skip numerical keys

        // Try finding the best match
        let matchedPokemon = findBestMatchingPokemon(pokemonEnum, viabilityMap);

        if (!matchedPokemon) {
            missingPokemon.push(pokemonEnum);
            continue;
        }

        const entry = viabilityMap[matchedPokemon];
        content += `    [Pokemon.${pokemonEnum}]: {\n`;

        for (const [field, value] of Object.entries(entry.fieldRatings)) {
            const fieldEnum = mapFieldName(field);

            if (!fieldEnum) {
                console.warn(`⚠️ Warning: Field "${field}" does not exist in Fields enum.`);
                missingFields.push(field);
                continue;
            }

            // Extract value correctly
            let fieldValue: string;
            if (value instanceof Decimal128) {
                fieldValue = value.toString();
            } else if (typeof value === "object" && value !== null && "$numberDecimal" in value) {
                fieldValue = value.$numberDecimal as string;
            } else {
                console.warn(`⚠️ Warning: Unexpected value for field "${field}" in Pokémon "${pokemonEnum}":`, value);
                continue;
            }

            content += `        [Fields.${fieldEnum}]: Decimal128.fromString("${fieldValue}"),\n`;
        }

        content += `    },\n`;
    }

    content += `};\n`;

    fs.writeFileSync(OUTPUT_FILE, content);
    console.log(`✅ Viability ratings saved to ${OUTPUT_FILE}`);

    // Print missing Pokémon
    if (missingPokemon.length > 0) {
        console.warn("\n⚠️ Missing Pokémon from MongoDB:");
        missingPokemon.forEach((pokemon) => console.warn(`  - ${pokemon}`));
    }

    // Print missing fields
    if (missingFields.length > 0) {
        console.warn("\n⚠️ Missing fields from Fields enum:");
        missingFields.forEach((field) => console.warn(`  - ${field}`));
    }

    await client.close();
}

fetchViabilityData();
