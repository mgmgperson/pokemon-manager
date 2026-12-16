import fs from "fs";
import path from "path";

// Paths for input and output files
const INPUT_FILE = path.join(__dirname, "../../reference-data/texts/viabilityTexts.ts");
const OUTPUT_FILE = path.join(__dirname, "../../reference-data/texts/viabilityDecimals.ts");

/**
 * Converts a viability text file from Decimal128 to Decimal.js format.
 */
function convertViabilityFile() {
    // Read the original file
    let content = fs.readFileSync(INPUT_FILE, "utf8");

    // Modify the import to use Decimal.js instead of MongoDB's Decimal128
    content = content.replace(`import { Decimal128 } from "mongodb";`, `import Decimal from "decimal.js";`);

    // Replace all occurrences of Decimal128.fromString("X") with new Decimal("X")
    content = content.replace(/Decimal128\.fromString\("([\d.]+)"\)/g, `new Decimal("$1")`);

    // Write the updated content to a new file
    fs.writeFileSync(OUTPUT_FILE, content);
    console.log(`✅ Converted viability ratings saved to ${OUTPUT_FILE}`);
}

// Run the conversion
convertViabilityFile();
