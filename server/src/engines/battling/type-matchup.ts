import type { Types } from '../../reference-data/enums/types';
import { allTypes, initTypes, type PokemonType } from '../../reference-data/type';

/**
 * What each step of type advantage is worth. A nudge, because moves are not simulated: an all-Water
 * team beats an equal all-Fire one about three times in four, and most battles barely notice.
 */
const TYPE_STEP = 1.04;
/** Twice weak or twice resisted is as far as a matchup goes. */
const MAX_STEPS = 2;
/** No effect counts like a double resistance, because a real Pokemon would use another move. */
const IMMUNE_STEPS = -2;

initTypes();
const typeById = new Map<Types, PokemonType>(allTypes.map((type) => [type.id, type]));

function stepsAgainst(attacking: Types, defending: Types): number {
  const defender = typeById.get(defending);
  if (!defender) return 0;
  if (defender.isWeakTo(attacking)) return 1;
  if (defender.isResistantTo(attacking)) return -1;
  return defender.immunities.includes(attacking) ? IMMUNE_STEPS : 0;
}

/** Factor on a strike's force, using whichever of the attacker's own types works best. */
export function typeMatchup(attacker: readonly Types[], defender: readonly Types[]): number {
  if (attacker.length === 0) return 1;
  const steps = attacker.map((attacking) =>
    defender.reduce((total, defending) => total + stepsAgainst(attacking, defending), 0),
  );
  return TYPE_STEP ** Math.min(MAX_STEPS, Math.max(-MAX_STEPS, ...steps));
}
