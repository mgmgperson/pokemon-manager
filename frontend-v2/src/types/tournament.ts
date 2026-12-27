export interface TournamentTemplate {
    id: number;
    name: string;
    description: string;
    region_id: number | null;
    region_name: string | null;
    frequency: string;
    start_month: number | null;
    team_type: string;
    default_rule_set_id: number | null;
    default_rule_set_name: string | null;
}

export interface StageTemplate {
    id: number;
    seq: number;
    stage_type: string;
    participants: number | null;
    groups: number | null;
    best_of: number;
    rule_set_id: number | null;
    rule_set_name: string | null;
}

export interface QualificationRule {
    id: number;
    criterion_type: string;
    value: string;
    notes: string | null;
}

export interface Prize {
    id: number;
    position: number;
    prize_type: string;
    value: number;
}

export interface Badge {
    id: number;
    code: string;
    name: string;
    category: string;
    description: string | null;
    region_id: number | null;
    region_name: string | null;
    tournament_template_id: number | null;
    tournament_name: string | null;
}

export interface TournamentDetail extends TournamentTemplate {
    stages: StageTemplate[];
    qualifications: QualificationRule[];
    prizes: Prize[];
    badges: Badge[];
}

export interface TournamentEvent {
    id: number;
    edition_label: string | null;
    start_date: string | null;
    end_date: string | null;
    status: string;
    winner: { id: number; name: string } | null;
    finalist: { id: number; name: string } | null;
}

export interface TournamentEventDetail {
    id: number;
    template_id: number;
    tournament_name: string;
    region_id: number | null;
    edition_label: string | null;
    start_date: string | null;
    end_date: string | null;
    stages: { id: number; stage_type: string }[];
    participants: EventEntrant[];
}

/** A trainer's place in one stage. */
export interface EventEntrant {
    id: number;
    seed: number | null;
    stage_event_id: number;
    trainer: { id: number; name: string };
}

export interface MatchSide {
    id: number;
    score: number | null;
    trainer: { id: number; name: string; region: { id: number; name: string | null } | null };
}

export interface TournamentMatch {
    id: number;
    stage: { seq: number; type: string };
    participant_a: MatchSide;
    participant_b: MatchSide;
    /** The id of the winning side. */
    winner_id: number | null;
}
