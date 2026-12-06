import { tourCalendar } from '../../../generators/tours/tourResults';
import { validateTourVenueProposals } from '../../../generators/tours/tourPath';
import { scopeKey } from '../title-history/title-history.repository';
import { availableTitleScopes, buildTitleReview } from '../title-history/title-history.service';
import { isTitleDate, TitleHistoryError } from '../title-history/title-history.validation';
import type { TourState } from './tour.repository';
import type { TourDraft, TourReview } from './tour.types';

export function buildTourReview(
  state: TourState,
  draft: TourDraft,
): Omit<TourReview, 'nonce' | 'token'> {
  if (draft.saveKey !== state.title.saveKey || draft.snapshot !== state.snapshot)
    throw new TitleHistoryError(
      409,
      'Tour context belongs to a different or changed save. Refresh, inspect and review again.',
    );
  const { tour, series, stops, battles } = draft.record;
  const issues: TourReview['issues'] = [],
    warnings: string[] = [];
  const issue = (field: string, message: string): void => {
    issues.push({ field, message });
  };
  const proposals = draft.new_venues ?? [];
  for (const message of validateTourVenueProposals(
    proposals,
    state.venueCities,
    tour.host_region_id,
  ))
    issue('new_venues', message);
  for (const proposal of proposals) {
    if (!stops.some((stop) => stop.stadium_id === null && stop.venue_key === proposal.key))
      issue('new_venues', 'Only new venues used by this reviewed itinerary may be created.');
    warnings.push(
      `CREATE stadium: ${proposal.name}, ${proposal.capacity.toLocaleString()} seats, city #${proposal.city_id}. This is a new world record, not an existing venue.`,
    );
  }
  const participants = [tour.trainer_a_id, tour.trainer_b_id];
  if (participants[0] === participants[1])
    issue('record.tour.trainer_b_id', 'A tour needs two different trainers.');
  for (const id of participants) {
    const trainer = state.title.trainers.find((trainer) => trainer.id === id);
    if (!trainer) issue('record.tour.trainer_a_id', `Unknown trainer #${id}.`);
    else if (
      trainer.birthdate &&
      isTitleDate(trainer.birthdate) &&
      trainer.birthdate > tour.starts_on
    )
      issue('record.tour.starts_on', `Trainer #${id} was not born at the start of this tour.`);
  }
  if (tour.id !== null && !state.previous)
    issue('record.tour.id', 'The tour to edit no longer exists.');
  if (!state.title.regions.some((region) => region.id === tour.host_region_id))
    issue('record.tour.host_region_id', 'Unknown hosting region.');
  if (tour.status !== 'completed')
    issue(
      'record.tour.status',
      'This editor saves completed historical tours, not a future simulation run.',
    );
  if (tour.winner_id === null || !participants.includes(tour.winner_id))
    issue('record.tour.winner_id', 'Choose one of the two participants as the fixed winner.');
  if (!isTitleDate(tour.starts_on) || tour.starts_on > state.title.gameDate)
    issue('record.tour.starts_on', 'Start date must be valid and not after the save date.');
  if (tour.ends_on === null || !isTitleDate(tour.ends_on) || tour.ends_on > state.title.gameDate)
    issue('record.tour.ends_on', 'End date must be valid and not after the save date.');
  if (
    (tour.relative_strength === 'even') !== (tour.favored_trainer_id === null) ||
    (tour.favored_trainer_id !== null && !participants.includes(tour.favored_trainer_id))
  )
    issue(
      'record.tour.favored_trainer_id',
      'Even strength has no favored trainer; other strengths must favor a participant.',
    );
  if ((tour.purpose === 'title') !== (tour.contested_scope !== null))
    issue('record.tour.contested_scope', 'Only title tours have a contested title scope.');
  if (
    tour.contested_scope &&
    !availableTitleScopes(state.title).some(
      (scope) => scopeKey(scope) === scopeKey(tour.contested_scope!),
    )
  )
    issue('record.tour.contested_scope', 'Unknown title scope.');
  if (tour.purpose === 'cup') {
    const stage = state.stages.find((stage) => stage.id === tour.parent_stage_event_id);
    if (!stage || stage.fixture_kind !== 'tour')
      issue('record.tour.parent_stage_event_id', 'A Cup tour must link to a tour-kind stage.');
    if (tour.participant_a_id === tour.participant_b_id)
      issue('record.tour.participant_b_id', 'Cup participants must be different.');
    for (const [index, id] of [tour.participant_a_id, tour.participant_b_id].entries()) {
      const members = state.members.filter((member) => member.participant_id === id);
      if (
        members.length !== 1 ||
        members[0].stage_event_id !== tour.parent_stage_event_id ||
        members[0].trainer_id !== participants[index]
      ) {
        issue(
          'record.tour.participant_a_id',
          'Each Cup participant must belong to this stage and resolve to exactly the matching single trainer.',
        );
      }
    }
  } else if (
    [
      tour.parent_stage_event_id,
      tour.participant_a_id,
      tour.participant_b_id,
      tour.round,
      tour.group_label,
    ].some((value) => value !== null)
  ) {
    issue(
      'record.tour.parent_stage_event_id',
      'Standalone tours cannot carry Cup links/round/group context.',
    );
  }
  let winsA = 0,
    winsB = 0,
    scoresValid = series.length >= 2;
  if (series.length < 2)
    issue('record.series', 'A completed tour needs two or three ordered, completed series.');
  series.forEach((score, index) => {
    if (
      score.ordinal !== index + 1 ||
      Math.max(score.wins_a, score.wins_b) !== 5 ||
      Math.min(score.wins_a, score.wins_b) > 4 ||
      winsA === 2 ||
      winsB === 2
    ) {
      issue(
        'record.series',
        'Series must be ordered 1–3, finish 5–0 through 5–4, and stop when someone wins two series.',
      );
      scoresValid = false;
    }
    winsA += Number(score.wins_a === 5);
    winsB += Number(score.wins_b === 5);
  });
  if (
    Math.max(winsA, winsB) !== 2 ||
    (winsA > winsB ? tour.trainer_a_id : tour.trainer_b_id) !== tour.winner_id
  ) {
    issue('record.series', 'Series results contradict the fixed tour winner.');
    scoresValid = false;
  }
  const calendar =
    scoresValid && isTitleDate(tour.starts_on) ? tourCalendar(tour.starts_on, series) : [];
  if (calendar.length && tour.ends_on !== calendar[calendar.length - 1].date)
    issue(
      'record.tour.ends_on',
      'End date must match continuous play, odd clinches and the single break day between series.',
    );
  if (tour.ends_on && tour.starts_on.slice(0, 7) !== tour.ends_on.slice(0, 7))
    warnings.push(
      'This explicitly dated tour crosses a month boundary; month-fit is a generation default, not a ban on authored dates.',
    );
  const seenStops = new Set<number>(),
    datedStops = new Set<string>();
  const alola =
    state.title.regions.find((region) => region.id === tour.host_region_id)?.name.toLowerCase() ===
    'alola';
  const usedVenueIds = new Set<number>();
  stops.forEach((stop, index) => {
    const field = `record.stops.${index}`;
    const proposal = proposals.find((proposal) => proposal.key === stop.venue_key);
    const city = state.venueCities.find((city) => city.id === proposal?.city_id);
    const venue =
      stop.stadium_id !== null
        ? state.venues.find((venue) => venue.id === stop.stadium_id)
        : proposal && city
          ? {
              name: proposal.name,
              capacity: proposal.capacity,
              city_name: city.name,
              region_id: city.region_id,
            }
          : undefined;
    if (stop.stadium_id !== null && stop.venue_key !== undefined)
      issue(field, 'An existing venue cannot also reference a proposed venue key.');
    if (seenStops.has(stop.ordinal)) issue(field, 'Duplicate stop ordinal.');
    seenStops.add(stop.ordinal);
    if (!venue || venue.region_id !== tour.host_region_id)
      issue(field, 'Venue must exist in the hosting region.');
    if (!stop.venue_name.trim() || !stop.city_name.trim())
      issue(field, 'Historical venue/city names cannot be blank.');
    const day = calendar.find((day) => day.stop_ordinal === stop.ordinal);
    if (calendar.length && stop.scheduled_on !== (day?.date ?? null))
      issue(
        field,
        'Stop dates must match their playing-day ordinal; unused tail stops remain undated.',
      );
    if (
      stop.scheduled_on !== null &&
      (!isTitleDate(stop.scheduled_on) || datedStops.has(stop.scheduled_on))
    )
      issue(field, 'Invalid or duplicate playing-day date.');
    if (stop.scheduled_on !== null) datedStops.add(stop.scheduled_on);
    if (
      venue &&
      (venue.name !== stop.venue_name ||
        venue.city_name !== stop.city_name ||
        venue.capacity !== stop.capacity)
    )
      warnings.push(
        `Stop ${stop.ordinal} uses explicitly reviewed historical metadata, not today’s venue metadata.`,
      );
    if (stop.stadium_id !== null) {
      if (usedVenueIds.has(stop.stadium_id))
        warnings.push(
          `Venue #${stop.stadium_id} is repeated by the supplied fixtures; no duplicate was selected automatically.`,
        );
      usedVenueIds.add(stop.stadium_id);
    }
    if (
      stop.stadium_id === null &&
      proposal &&
      (stop.venue_name !== proposal.name ||
        stop.capacity !== proposal.capacity ||
        stop.city_name !== city?.name)
    )
      issue(
        field,
        'New venue snapshots must exactly match their approved name, city and capacity.',
      );
    if (alola && venue) {
      if (stop.stadium_id === null && (day?.day === 1 || day?.day === 17))
        issue(
          field,
          'Alola anchor sites must be the existing altars, not newly named substitutes.',
        );
      if (day?.day === 1 && venue.name !== 'Altar of the Sunne')
        issue(field, 'Alola Day 1 starts at Altar of the Sunne.');
      if (day?.day === 17 && venue.name !== 'Altar of the Moone')
        issue(field, 'Literal Alola Day 17 uses Altar of the Moone.');
      if (venue.name === 'Altar of the Moone' && day && day.day !== 17)
        issue(field, 'Moone is reserved for literal Day 17, not every finale.');
      if (venue.name === 'Altar of the Moone' && stop.ordinal !== 15)
        issue(field, 'Moone belongs to potential playing stop 15, usable only on calendar Day 17.');
    }
    if (
      stop.scheduled_on &&
      state.bookings.some(
        (booking) =>
          booking.tour_id !== tour.id &&
          booking.stadium_id === stop.stadium_id &&
          booking.scheduled_on === stop.scheduled_on,
      )
    )
      warnings.push(
        `Stop ${stop.ordinal} shares a date/venue with another saved tour; review the clash.`,
      );
  });
  const seenBattles = new Set<string>(),
    dailySlots = new Set<string>();
  battles.forEach((battle, index) => {
    const field = `record.battles.${index}`;
    const key = `${battle.series_ordinal}:${battle.ordinal}`,
      slotKey = `${battle.stop_ordinal}:${battle.daily_slot}`;
    if (seenBattles.has(key) || dailySlots.has(slotKey))
      issue(field, 'Duplicate series battle or daily slot.');
    seenBattles.add(key);
    dailySlots.add(slotKey);
    const score = series.find((score) => score.ordinal === battle.series_ordinal);
    if (!score || battle.ordinal > score.wins_a + score.wins_b)
      issue(field, 'Battle falls outside its series.');
    const day = calendar.find(
      (day) =>
        day.series_ordinal === battle.series_ordinal &&
        day.games.some((game) => game.ordinal === battle.ordinal),
    );
    if (
      !day ||
      day.stop_ordinal !== battle.stop_ordinal ||
      day.games.find((game) => game.ordinal === battle.ordinal)?.daily_slot !== battle.daily_slot
    )
      issue(field, 'Battle date/slot violates the two-per-day cadence or series break.');
    if (
      !stops.some((stop) => stop.ordinal === battle.stop_ordinal && stop.scheduled_on === day?.date)
    )
      issue(field, 'Known battles require the matching dated venue stop.');
    if (!participants.includes(battle.winner_id))
      issue(field, 'Battle winner is not a tour participant.');
    const unknown = battle.score_a === null && battle.score_b === null;
    const aWins = battle.winner_id === tour.trainer_a_id;
    if (
      !unknown &&
      (battle.score_a === null ||
        battle.score_b === null ||
        (aWins
          ? battle.score_a !== 6 || battle.score_b > 5
          : battle.score_b !== 6 || battle.score_a > 5))
    )
      issue(field, 'Optional 6v6 scores must be paired and agree with the winner (6 versus 0–5).');
    if (
      score &&
      battle.ordinal === score.wins_a + score.wins_b &&
      battle.winner_id !== (score.wins_a === 5 ? tour.trainer_a_id : tour.trainer_b_id)
    )
      issue(field, 'The clinching battle must be won by the series winner.');
  });
  for (const score of series) {
    const known = battles.filter((battle) => battle.series_ordinal === score.ordinal);
    for (const [id, expected] of [
      [tour.trainer_a_id, score.wins_a],
      [tour.trainer_b_id, score.wins_b],
    ]) {
      const won = known.filter((battle) => battle.winner_id === id);
      if (
        won.length > expected ||
        (expected === 5 &&
          won.filter((battle) => battle.ordinal < score.wins_a + score.wins_b).length > 4)
      )
        issue(
          'record.battles',
          'Known battle results contradict the series total or clinch early.',
        );
    }
  }
  let titleReview: TourReview['titleReview'] = null;
  if (draft.reigns) {
    if (draft.reign_mode === 'unfinished') {
      if (!state.reignDraftsReady)
        issue(
          'reigns',
          'Upgrade this save to store tour-linked unfinished history. No dates need to be invented.',
        );
      if (state.previousLinks.length)
        issue(
          'reigns',
          'This tour already has finalized reign links. Edit its exact history without replacing it with unfinished records.',
        );
      if (tour.winner_id !== tour.trainer_b_id)
        issue(
          'reigns',
          'A successful defense needs no title transfer. Use the exact history editor for separate corrections.',
        );
      const validationDraft = {
        ...draft.reigns,
        scopes: draft.reigns.scopes.map((scope) => {
          const oldScope = state.title.scopes.find((old) => scopeKey(old) === scopeKey(scope));
          if (scope.adopt || oldScope?.history_adopted)
            issue(
              'reigns',
              'Unfinished tour history cannot adopt or replace an authoritative exact-date timeline.',
            );
          const retained = state.title.reigns
            .filter(
              (row) =>
                row.scope_id === oldScope?.id && !scope.reigns.some((entry) => entry.id === row.id),
            )
            .map((row) => ({
              ...row,
              key: `reign-${row.id}`,
              trainer_name:
                state.title.trainers.find((trainer) => trainer.id === row.trainer_id)?.name ?? '',
            }));
          return { ...scope, reigns: [...scope.reigns, ...retained] };
        }),
      };
      const validation = buildTitleReview(state.title, validationDraft, tour.id);
      for (const entry of validation.issues) {
        const row = draft.reigns.scopes
          .find((scope) => scopeKey(scope) === entry.scope)
          ?.reigns.find((row) => row.key === entry.key);
        // Only absent dates stay unresolved; malformed or contradictory dates still reject.
        if (
          row &&
          ((entry.field === 'starts_on' && row.starts_on === '') ||
            (entry.field === 'ends_on' && row.ends_on === ''))
        )
          continue;
        issue('reigns', `${entry.scope}: ${entry.message}`);
      }
      for (const scope of draft.reigns.scopes)
        for (const row of scope.reigns) {
          if (
            row.trainer_id === null ||
            !participants.includes(row.trainer_id) ||
            !draft.reign_links.some(
              (link) => scopeKey(link.scope) === scopeKey(scope) && link.key === row.key,
            )
          )
            issue('reigns', 'Only linked participant reigns belong in unfinished tour history.');
          const startYear =
            row.starts_year ??
            (isTitleDate(row.starts_on) ? Number(row.starts_on.slice(0, 4)) : undefined);
          const endYear =
            row.ends_year ??
            (row.ends_on && isTitleDate(row.ends_on) ? Number(row.ends_on.slice(0, 4)) : undefined);
          const saveYear = Number(state.title.gameDate.slice(0, 4));
          const birthdate = state.title.trainers.find(
            (trainer) => trainer.id === row.trainer_id,
          )?.birthdate;
          if (
            (startYear && (startYear > saveYear || (endYear && startYear > endYear))) ||
            (endYear && endYear > saveYear)
          )
            issue('reigns', 'Known reign years contradict the tour or save date.');
          if (
            startYear &&
            birthdate &&
            isTitleDate(birthdate) &&
            startYear < Number(birthdate.slice(0, 4))
          )
            issue('reigns', 'Known reign year is before the trainer was born.');
        }
      warnings.push(
        'These tour-linked boundaries will be saved as unfinished history. Unknown dates stay unknown; canonical reigns and current league holders are unchanged.',
      );
    } else {
      titleReview = buildTitleReview(state.title, draft.reigns, tour.id);
      issues.push(
        ...titleReview.issues.map((entry) => ({
          field: 'reigns',
          message: `${entry.scope}: ${entry.message}`,
        })),
      );
    }
    for (const scope of draft.reigns.scopes) {
      if (
        !tour.contested_scope ||
        (scopeKey(scope) !== scopeKey(tour.contested_scope) &&
          !(
            tour.contested_scope.kind === 'champion' &&
            scope.kind === 'elite_four' &&
            scope.region_id === tour.contested_scope.region_id
          ) &&
          !(
            tour.contested_scope.kind === 'grand_champion' &&
            scope.kind === 'champion' &&
            tour.winner_id === tour.trainer_b_id
          ))
      ) {
        issue(
          'reigns',
          'Only the contested title and explicitly related promotion/demotion scopes belong in this tour bundle.',
        );
      }
    }
  }
  if (draft.reign_mode === 'unfinished' && !draft.reigns)
    issue('reigns', 'Prepare the title transfer before saving unfinished history.');
  const seenLinks = new Set<string>();
  const resolveLinkedReign = (link: TourDraft['reign_links'][number]) => {
    const attached = draft.reigns?.scopes.find((scope) => scopeKey(scope) === scopeKey(link.scope));
    const savedScope = state.title.scopes.find((scope) => scopeKey(scope) === scopeKey(link.scope));
    return attached
      ? attached.reigns.find((reign) => reign.key === link.key)
      : state.title.reigns.find(
          (reign) => reign.scope_id === savedScope?.id && link.key === `reign-${reign.id}`,
        );
  };
  for (const link of draft.reign_links) {
    const key = `${scopeKey(link.scope)}:${link.key}:${link.role}`;
    if (seenLinks.has(key)) issue('reign_links', 'Duplicate reign link.');
    seenLinks.add(key);
    const reign = resolveLinkedReign(link);
    if (
      draft.reign_mode === 'unfinished' &&
      !draft.reigns?.scopes.some(
        (scope) =>
          scopeKey(scope) === scopeKey(link.scope) &&
          scope.reigns.some((row) => row.key === link.key),
      )
    )
      issue(
        'reign_links',
        'Unfinished boundary links must refer to the attached participant reigns.',
      );
    if (draft.reign_mode === 'unfinished' && reign)
      for (const pending of state.pendingReigns ?? []) {
        if (pending.tour_id === tour.id) continue;
        const other = pending.reigns.scopes.find(
          (scope) => scopeKey(scope) === scopeKey(link.scope),
        );
        if (
          other?.reigns.some(
            (row) =>
              row.trainer_id === reign.trainer_id &&
              (row.key === link.key ||
                (reign.id !== null && row.id === reign.id) ||
                (reign.source_ref !== null && row.source_ref === reign.source_ref)) &&
              pending.reign_links.some(
                (known) =>
                  scopeKey(known.scope) === scopeKey(link.scope) &&
                  known.key === row.key &&
                  known.role === link.role,
              ),
          )
        ) {
          issue(
            'reign_links',
            `This reign boundary is already recorded by tour #${pending.tour_id}. Edit that tour instead of recording a second cause.`,
          );
        }
      }
    const saved = reign?.id ? state.title.reigns.find((entry) => entry.id === reign.id) : undefined;
    if (!reign || tour.purpose !== 'title' || !tour.contested_scope) {
      issue('reign_links', 'Resolve each reign link to a reviewed title-tour timeline row.');
      continue;
    }
    if (
      saved?.[`${link.role}_tour_id`] !== null &&
      saved?.[`${link.role}_tour_id`] !== undefined &&
      saved[`${link.role}_tour_id`] !== tour.id
    )
      issue(
        'reign_links',
        'This reign already links to another tour; it cannot be silently reassigned.',
      );
    if (link.role === 'acquisition') {
      const winnerAcquires =
        scopeKey(link.scope) === scopeKey(tour.contested_scope) &&
        reign.trainer_id === tour.winner_id;
      const grandDemotion =
        tour.contested_scope.kind === 'grand_champion' &&
        tour.winner_id === tour.trainer_b_id &&
        link.scope.kind === 'champion' &&
        reign.trainer_id === tour.trainer_a_id;
      if ((!winnerAcquires && !grandDemotion) || reign.starts_on !== tour.ends_on)
        issue(
          'reign_links',
          'Acquisition must match the winning title or explicit Grand-to-Champion demotion, on the final tour date.',
        );
    } else {
      const lostTitle =
        scopeKey(link.scope) === scopeKey(tour.contested_scope) &&
        reign.trainer_id !== tour.winner_id;
      const promotion =
        tour.contested_scope.kind === 'champion' &&
        link.scope.kind === 'elite_four' &&
        link.scope.region_id === tour.contested_scope.region_id &&
        reign.trainer_id === tour.winner_id;
      const grandPromotion =
        tour.contested_scope.kind === 'grand_champion' &&
        tour.winner_id === tour.trainer_b_id &&
        link.scope.kind === 'champion' &&
        reign.trainer_id === tour.winner_id;
      if (
        (!lostTitle && !promotion && !grandPromotion) ||
        reign.trainer_id === null ||
        !participants.includes(reign.trainer_id) ||
        reign.ends_on !== tour.ends_on
      )
        issue(
          'reign_links',
          'Ending must match the losing title holder or explicit promotion, on the final tour date.',
        );
    }
  }
  if (draft.reign_mode === 'unfinished' && tour.contested_scope) {
    for (const [role, trainerId] of [
      ['ending', tour.trainer_a_id],
      ['acquisition', tour.trainer_b_id],
    ] as const) {
      if (
        !draft.reign_links.some(
          (link) =>
            scopeKey(link.scope) === scopeKey(tour.contested_scope!) &&
            link.role === role &&
            resolveLinkedReign(link)?.trainer_id === trainerId,
        )
      )
        issue(
          'reign_links',
          'A title transfer must include both the former holder ending and the new holder beginning.',
        );
    }
  }
  if (tour.contested_scope?.kind === 'grand_champion') {
    const hasLink = (
      kind: string,
      regionId: number | null,
      role: string,
      trainerId: number,
    ): boolean =>
      draft.reign_links.some(
        (link) =>
          link.scope.kind === kind &&
          link.scope.region_id === regionId &&
          link.role === role &&
          resolveLinkedReign(link)?.trainer_id === trainerId,
      );
    for (const scope of draft.reigns?.scopes.filter((scope) => scope.kind === 'champion') ?? []) {
      if (
        !hasLink('grand_champion', null, 'ending', tour.trainer_a_id) ||
        !hasLink('grand_champion', null, 'acquisition', tour.trainer_b_id) ||
        !hasLink('champion', scope.region_id, 'ending', tour.trainer_b_id) ||
        !hasLink('champion', scope.region_id, 'acquisition', tour.trainer_a_id)
      ) {
        issue(
          'reign_links',
          'A paired Grand/Champion swap needs all four links: end both former reigns and start both new reigns on the final tour date.',
        );
      }
    }
  }
  for (const other of state.tours) {
    if (
      other.id !== tour.id &&
      other.status !== 'canceled' &&
      other.starts_on <= (tour.ends_on ?? tour.starts_on) &&
      (other.ends_on ?? other.starts_on) >= tour.starts_on &&
      [other.trainer_a_id, other.trainer_b_id].some((id) => participants.includes(id))
    )
      warnings.push(
        `Tour #${other.id} overlaps dates for a participant; no universal travel rule was invented.`,
      );
  }
  if (!state.title.schemaReady)
    warnings.push(
      'Schema upgrade required before saving; proposals/review/export do not migrate the save.',
    );
  warnings.push(
    'No history or current-title change is inferred from the result. Only attached, explicitly reviewed reign edits/links are applied.',
  );
  const total = series.reduce((count, score) => count + score.wins_a + score.wins_b, 0);
  return {
    draft,
    issues,
    warnings: [...new Set(warnings)],
    calendar,
    before: state.previous,
    before_links: state.previousLinks,
    titleReview,
    coverage: {
      known: battles.length,
      total,
      mode: battles.length === 0 ? 'summary' : battles.length === total ? 'complete' : 'partial',
    },
    canApply: state.title.schemaReady && issues.length === 0,
  };
}
