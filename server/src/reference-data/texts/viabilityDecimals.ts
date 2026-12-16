import { Pokemon } from "../enums/pokemon";
import { Fields } from "../enums/fields";
import Decimal from "decimal.js";
import { decimalTable, readDataFile } from '../../infrastructure/data-files';

export const viabilityRatings: Record<Pokemon, Record<Fields, Decimal>> = decimalTable(readDataFile('reference/viability-ratings.json'));
