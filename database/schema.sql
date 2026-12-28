-- Locations

CREATE TABLE region (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    population INTEGER
);

CREATE TABLE city (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    region_id INTEGER NOT NULL,
    population INTEGER,
    x_coordinate FLOAT,
    y_coordinate FLOAT,
    description TEXT,
    location_id INTEGER,
    FOREIGN KEY (region_id) REFERENCES region(id),
    FOREIGN KEY (location_id) REFERENCES location(id)
);

CREATE INDEX city_location_idx ON city(location_id);

CREATE TABLE stadium (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT,
    type TEXT,
    capacity INTEGER,
    city_id INTEGER NOT NULL,
    FOREIGN KEY (city_id) REFERENCES city(id)
);

-- Name frequencies by region
CREATE TABLE region_name_frequency (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    region_id INTEGER NOT NULL,
    frequency INTEGER NOT NULL,
    country TEXT NOT NULL,
    type TEXT NOT NULL CHECK(type IN ('F', 'S')),
    FOREIGN KEY (region_id) REFERENCES region(id)
);

-- League

CREATE TABLE gym_leader (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trainer_id INTEGER NOT NULL,
    badge INTEGER NOT NULL,
    city_id INTEGER NOT NULL,
    type TEXT,
    FOREIGN KEY (city_id) REFERENCES city(id),
    FOREIGN KEY (trainer_id) REFERENCES trainer(id),
    FOREIGN KEY (badge) REFERENCES badge(id)
);

CREATE TABLE elite_four (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trainer_id INTEGER NOT NULL,
    region_id INTEGER NOT NULL,
    FOREIGN KEY (region_id) REFERENCES region(id),
    FOREIGN KEY (trainer_id) REFERENCES trainer(id)
);

CREATE TABLE champion (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trainer_id INTEGER NOT NULL,
    region_id INTEGER NOT NULL,
    FOREIGN KEY (region_id) REFERENCES region(id),
    FOREIGN KEY (trainer_id) REFERENCES trainer(id)
);

CREATE TABLE grand_champion (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trainer_id INTEGER NOT NULL,
    FOREIGN KEY (trainer_id) REFERENCES trainer(id)
);

-- Trainers

CREATE TABLE trainer (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    fname TEXT,
    lname TEXT,
    region_id INTEGER,
    birthdate TEXT,  -- Storing dates as text in ISO 8601 format
    pwtr_rating FLOAT,
    peak_rating FLOAT,
    peak_rank INTEGER,
    active_status BOOLEAN,
    estimated_peak_ability INTEGER CHECK (estimated_peak_ability IS NULL OR (typeof(estimated_peak_ability) = 'integer' AND estimated_peak_ability BETWEEN 0 AND 99)),
    estimated_peak_ability_year INTEGER CHECK (estimated_peak_ability_year IS NULL OR (estimated_peak_ability IS NOT NULL AND typeof(estimated_peak_ability_year) = 'integer')),
    FOREIGN KEY (region_id) REFERENCES region(id)
);

-- Pokemon

CREATE TABLE pokemon (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trainer_id INTEGER NOT NULL,
    species_id INTEGER NOT NULL, --to use with PokeAPI first, then switch later
    pokemon_id INTEGER, -- using pokemon path of PokeAPI
    level INTEGER,

    ot_name TEXT,
    ot_id INTEGER,

    -- new
    nickname TEXT,
    attack INTEGER,
    defense INTEGER,
    special_attack INTEGER,
    special_defense INTEGER,
    speed INTEGER,
    hp INTEGER,
    happiness INTEGER,

    -- evs/ivs
    iv_hp INTEGER,
    iv_attack INTEGER,
    iv_defense INTEGER,
    iv_special_attack INTEGER,
    iv_special_defense INTEGER,
    iv_speed INTEGER,
    
    ev_hp INTEGER,
    ev_attack INTEGER,
    ev_defense INTEGER,
    ev_special_attack INTEGER,
    ev_special_defense INTEGER,
    ev_speed INTEGER,

    -- relate to other tables, pokeapi first then swap
    nature_id INTEGER,
    ability_id INTEGER,

    -- flavor attributes
    gender TEXT,
    shiny BOOLEAN,
    pokeball_id INTEGER,
    held_item_id INTEGER,
    experience_points INTEGER,
    is_gigantamax BOOLEAN,
    is_mega BOOLEAN,
    date_met_at TEXT,
    location_met_at TEXT,
    level_met_at INTEGER,

    -- stats
    current_hp INTEGER,
    current_strength INTEGER, -- includes fatigue from training
    status_id INTEGER,
    battles_won INTEGER,
    battles_lost INTEGER,
    kills INTEGER,
    deaths INTEGER,

    -- training
    training_efficiency INTEGER,


    FOREIGN KEY (trainer_id) REFERENCES trainer(id)
);


-- Ratings
CREATE TABLE rating (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trainer_id INTEGER NOT NULL,
    year INTEGER,
    overall_rating INTEGER,
    typing_rating INTEGER,
    mixed_rating INTEGER,
    special_rating INTEGER,
    FOREIGN KEY (trainer_id) REFERENCES trainer(id)
);

CREATE TABLE format_rating (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    rating_id INTEGER NOT NULL,
    singles_rating INTEGER,
    doubles_rating INTEGER,
    tag_battle_rating INTEGER,
    battle_factory_rating INTEGER,
    rotation_rating INTEGER,
    sixes_rating INTEGER,
    threes_rating INTEGER,
    twos_rating INTEGER,
    FOREIGN KEY (rating_id) REFERENCES rating(id)
);

CREATE TABLE field_rating (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    rating_id INTEGER NOT NULL,
    pumped_field_rating INTEGER,
    windy_field_rating INTEGER,
    corrosive_field_rating INTEGER,
    desert_field_rating INTEGER,
    cliffs_field_rating INTEGER,
    swarm_field_rating INTEGER,
    haunted_field_rating INTEGER,
    factory_field_rating INTEGER,
    infernal_field_rating INTEGER,
    watersurface_field_rating INTEGER,
    grassy_field_rating INTEGER,
    electirized_field_rating INTEGER,
    psychic_field_rating INTEGER,
    icy_field_rating INTEGER,
    draconidden_field_rating INTEGER,
    darkcavern_field_rating INTEGER,
    misty_field_rating INTEGER,
    city_field_rating INTEGER,
    mirror_field_rating INTEGER,
    concertvenue_field_rating INTEGER,
    crystalcavern_field_rating INTEGER,
    waterfall_field_rating INTEGER,
    volcanic_field_rating INTEGER,
    forest_field_rating INTEGER,
    flowergarden_field_rating INTEGER,
    swamp_field_rating INTEGER,
    bewitchedwoods_field_rating INTEGER,
    murkwatersurface_field_rating INTEGER,
    smoky_field_rating INTEGER,
    frozendimensional_field_rating INTEGER,
    valleyofwinds_field_rating INTEGER,
    losthotel_field_rating INTEGER,
    taiga_field_rating INTEGER,
    ashenbeach_field_rating INTEGER,
    underwater_field_rating INTEGER,
    starlightarena_field_rating INTEGER,
    snowymountain_field_rating INTEGER,
    bigtop_field_rating INTEGER,
    backalley_field_rating INTEGER,
    neutral_field_rating INTEGER,
    chess_field_rating INTEGER,
    deepearth_field_rating INTEGER,
    inverse_field_rating INTEGER,
    glitch_field_rating INTEGER,
    dimensional_field_rating INTEGER,
    colosseum_field_rating INTEGER,
    trickster_field_rating INTEGER,
    fantasy_field_rating INTEGER,
    rainbow_field_rating INTEGER,
    newworld_field_rating INTEGER,
    FOREIGN KEY (rating_id) REFERENCES rating(id)
);

CREATE TABLE mental_rating (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    rating_id INTEGER NOT NULL,
    
    -- new ratings

    -- in-battle
    planning_rating INTEGER,
    risk_rating INTEGER,
    prediction_rating INTEGER,
    clutch_rating INTEGER,
    consistency_rating INTEGER,
    motivation_rating INTEGER, --refers to the trainer's ability to motivate their pokemon
    pokemon_knowledge_rating INTEGER, --refers to the trainer's knowledge of pokemon
    trainer_knowledge_rating INTEGER, --refers to the trainer's knowledge of other trainers

    -- out-of-battle
    training_rating INTEGER, --refers to the trainer's ability to train their pokemon
    conditioning_rating INTEGER,
    determination_rating INTEGER,
    facilities_rating INTEGER,
    
    -- overall
    attack_rating INTEGER,
    defense_rating INTEGER,
    speed_rating INTEGER,
    gimmick_rating INTEGER,
    

    FOREIGN KEY (rating_id) REFERENCES rating(id)
);


-- TODO: matches, tournaments, and seasons

-- TODO: PPL

-- TODO: Tours

-- TODO: Specific pokemon data (abilities, moves, etc.)


-- Junction tables

-- What a trainer carries from one simulated day to the next; made when the first day is played.
-- No row means a new trainer.
CREATE TABLE trainer_progress (
    trainer_id INTEGER PRIMARY KEY REFERENCES trainer(id),
    rated_matches INTEGER NOT NULL DEFAULT 0,
    form REAL NOT NULL DEFAULT 0,        -- Running average of result minus expected
    -- Added at the first month's end, and empty for a trainer until theirs
    exact_overall REAL,                  -- Overall before rounding
    growth_luck REAL,                    -- Carried over so luck comes in spurts; 0 is ordinary
    pokemon_overall REAL,                -- The overall their Pokemon have been trained up to
    above_best TEXT,                     -- JSON list of ratings shown as 99 and how far above it they really are
    -- Added at the first season's end
    joined_on DATE,                      -- Empty for whoever was there before the simulation
    left_on DATE
);

-- How good every active trainer was at each month's end; made at the first one.
CREATE TABLE trainer_month (
    trainer_id INTEGER NOT NULL REFERENCES trainer(id),
    month INTEGER NOT NULL,              -- 203611 is November 2036
    overall INTEGER,
    pwtr INTEGER,
    rank INTEGER,
    PRIMARY KEY (trainer_id, month)
) WITHOUT ROWID;

-- Who knocked out whom in a simulated match: a JSON list of [Pokemon that fainted, Pokemon that did it], in order.
CREATE TABLE match_knockouts (
    match_id INTEGER PRIMARY KEY REFERENCES match(id),
    log TEXT NOT NULL
);

CREATE TABLE trainer_hometown (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trainer_id INTEGER NOT NULL,
    city_id INTEGER NOT NULL,
    FOREIGN KEY (trainer_id) REFERENCES trainer(id),
    FOREIGN KEY (city_id) REFERENCES city(id)
);

-- TODO: More trainer infos, game functionality


CREATE TABLE game_state (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    save_name TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    last_played_at TEXT NOT NULL DEFAULT (datetime('now')),

    -- in-world clock
    current_date TEXT NOT NULL,         
    current_time TEXT NOT NULL,
    dice_seed INTEGER,                  -- Seeds every simulated event; drawn when the first day is played

    active_trainer_id INTEGER NOT NULL, -- The trainer currently being played
    active_location_id INTEGER NOT NULL, -- The current location of the active trainer

    -- current_action TEXT CHECK(current_action IN (
    --     'exploring', 'battling', 'training', 'traveling', 'resting'
    -- )) DEFAULT 'exploring',
    -- destination INTEGER DEFAULT NULL, -- For travel actions, can be a location ID
    -- progress INTEGER DEFAULT 0, -- Progress in the current action (e.g., travel distance, training fatigue)

    FOREIGN KEY (active_trainer_id) REFERENCES trainer(id),
    FOREIGN KEY (active_location_id) REFERENCES location(id)
    -- FOREIGN KEY (destination) REFERENCES location(id)
);


CREATE TABLE trainer_finance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trainer_id INTEGER NOT NULL,
    balance INTEGER DEFAULT 0, 
    debt INTEGER DEFAULT 0, 
    FOREIGN KEY (trainer_id) REFERENCES trainer(id)
);

CREATE TABLE financial_transaction (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trainer_id INTEGER NOT NULL,
    amount INTEGER NOT NULL,
    description TEXT,
    date TEXT NOT NULL,
    category TEXT CHECK(category IN (
        'prize', 'wages', 'sponsor', 'training', 'travel',
        'item_purchase', 'sale', 'taxes', 'misc'
    )),
    FOREIGN KEY (trainer_id) REFERENCES trainer(id)
);

CREATE TABLE inventory (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trainer_id INTEGER NOT NULL,
    item_id INTEGER NOT NULL,
    quantity INTEGER DEFAULT 1,
    UNIQUE (trainer_id, item_id),
    FOREIGN KEY (trainer_id) REFERENCES trainer(id)
);

CREATE TABLE training_program (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    focus_stat TEXT CHECK(focus_stat IN (
        'hp', 'attack', 'defense', 'special_attack',
        'special_defense', 'speed', 'happiness', 'bond', 'move'
    )),
    base_duration INTEGER NOT NULL,
    fatigue_cost INTEGER NOT NULL DEFAULT 5,
    cost INTEGER NOT NULL DEFAULT 100, -- cost in in-game currency
    trainer_id INTEGER NOT NULL,
    description TEXT,
    FOREIGN KEY (trainer_id) REFERENCES trainer(id)
);

CREATE TABLE training_session (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pokemon_id INTEGER NOT NULL,
    program_id INTEGER NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT,
    success BOOLEAN,
    fatigue INTEGER DEFAULT 0, -- fatigue accumulated during the session
    notes TEXT,
    FOREIGN KEY (pokemon_id) REFERENCES pokemon(id),
    FOREIGN KEY (program_id) REFERENCES training_program(id)
);

CREATE TABLE injury (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    approximate_healing_time INTEGER NOT NULL, -- days
    description TEXT,
    pokemon_id INTEGER NOT NULL,
    FOREIGN KEY (pokemon_id) REFERENCES pokemon(id)  
);

CREATE TABLE pokemon_injury (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pokemon_id INTEGER NOT NULL,
    injury_id INTEGER NOT NULL,
    healing_time INTEGER NOT NULL, -- days
    FOREIGN KEY (pokemon_id) REFERENCES pokemon(id),
    FOREIGN KEY (injury_id) REFERENCES injury(id)
);

CREATE TABLE message (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sent_at TEXT NOT NULL DEFAULT (datetime('now')),
    sender TEXT,
    subject TEXT NOT NULL,
    body TEXT NOT NULL,
    is_read BOOLEAN DEFAULT FALSE,
    message_type TEXT CHECK(message_type IN (
        'battle_result', 'offer', 'news', 'tutorial', 'alert', 'finance'
    ))
);

-- Locations
CREATE TABLE location (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    region_id INTEGER NOT NULL,
    description TEXT,
    population INTEGER,


    -- polygonal area for more complex locations
    area_coordinates TEXT, -- JSON array of coordinate pairs (latitude, longitude)

    travel_time INTEGER, -- rating for how long it takes to travel across the location, 1 very quick, 5 very long (might be due to change into travel time in days)

    parent_location_id INTEGER, -- For sub-zones or nested areas
    accessibility INTEGER DEFAULT 1, -- How accessible the location is (1-5 scale), 1 accessible, 5 very inaccessible (might be due to change into HM compatibility)
    FOREIGN KEY (region_id) REFERENCES region(id),
    FOREIGN KEY (parent_location_id) REFERENCES location(id)
);

CREATE TABLE terrain_spawn (
    terrain_id INTEGER NOT NULL,
    pokemon_id INTEGER NOT NULL,
    rate INTEGER NOT NULL, -- relative spawn rate or weight
    time_of_day TEXT CHECK (time_of_day IN ('day', 'night', 'dawn', 'dusk', 'any')) DEFAULT 'any',
    season TEXT CHECK (season IN ('spring', 'summer', 'autumn', 'winter', 'any')) DEFAULT 'any',
    min_level INTEGER DEFAULT 1,
    max_level INTEGER DEFAULT 100,
    encounter_type TEXT CHECK(encounter_type IN ('grass', 'water', 'cave', 'sky', 'fishing', 'event')) DEFAULT 'grass',
    PRIMARY KEY (terrain_id, pokemon_id, time_of_day, season, encounter_type),
    FOREIGN KEY (terrain_id) REFERENCES terrain(id)
);

CREATE TABLE terrain (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT UNIQUE NOT NULL, -- short code for referencing
    name TEXT NOT NULL,
    default_field_id INTEGER, -- use with field effects
    description TEXT
);

CREATE TABLE location_terrain (
    location_id INTEGER NOT NULL,
    terrain_id  INTEGER NOT NULL,
    rate INTEGER NOT NULL, -- relative frequency of this terrain in the location
    field_id INTEGER, -- use with field effects
    PRIMARY KEY (location_id, terrain_id),
    FOREIGN KEY (location_id) REFERENCES location(id),
    FOREIGN KEY (terrain_id)  REFERENCES terrain(id)
);

CREATE TABLE region_generation_spawn ( -- corresponding a pokemon's generation to a dynamic region
    region_id INTEGER NOT NULL,
    generation INTEGER NOT NULL,
    rate INTEGER NOT NULL, -- relative spawn rate or weight
    PRIMARY KEY (region_id, generation),
    FOREIGN KEY (region_id) REFERENCES region(id)
);

CREATE TABLE shop (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    -- 'regional' means “applies to all locations tagged with X terrain OR region”
    -- 'special'  means “only at the specific location below”
    scope TEXT NOT NULL CHECK(scope IN ('regional', 'special')),
    region_id   INTEGER,
    terrain_id  INTEGER,
    location_id INTEGER,
    description TEXT,
    markup REAL DEFAULT 1.00,

    FOREIGN KEY (region_id)  REFERENCES region(id),
    FOREIGN KEY (terrain_id) REFERENCES terrain(id),
    FOREIGN KEY (location_id)REFERENCES location(id)
);

CREATE TABLE shop_item (
    shop_id  INTEGER NOT NULL,
    item_id  INTEGER NOT NULL,
    price    INTEGER NOT NULL,
    stock    INTEGER,            -- NULL = infinite stock
    PRIMARY KEY (shop_id, item_id),
    FOREIGN KEY (shop_id) REFERENCES shop(id)
);

CREATE TABLE travel_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trainer_id INTEGER NOT NULL,
    from_location_id INTEGER,
    to_location_id INTEGER,
    departure_time TEXT,
    arrival_time TEXT,
    notes TEXT,
    FOREIGN KEY (trainer_id) REFERENCES trainer(id),
    FOREIGN KEY (from_location_id) REFERENCES location(id),
    FOREIGN KEY (to_location_id) REFERENCES location(id)
);

CREATE TABLE tournament_template (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT,
    region_id INTEGER,                 -- NULL ⇒ global
    frequency TEXT CHECK (             -- for auto‑scheduling
        frequency IN ('one_off','annual','biennial','seasonal','monthly')
    ) DEFAULT 'one_off',
    start_month INTEGER,               -- e.g. 6 = June Conference
    team_type TEXT CHECK (             -- singles, teams of 2‑6, leagues, etc.
        team_type IN ('single','team')
    ) DEFAULT 'single',
    default_rule_set_id INTEGER,       -- FK below
    created_by_user_id INTEGER,        -- if players design their own

    FOREIGN KEY (region_id) REFERENCES region(id),
    FOREIGN KEY (default_rule_set_id) REFERENCES rule_set(id)
);

/* A concrete running instance (eg. 2027 Kanto Conference). */
CREATE TABLE tournament_event (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    template_id INTEGER NOT NULL,
    edition_label TEXT,                -- "152nd Indigo Conference"
    start_date TEXT,
    end_date   TEXT,
    status TEXT CHECK(
        status IN ('scheduled','ongoing','completed','canceled')
    ) DEFAULT 'scheduled',
    FOREIGN KEY (template_id) REFERENCES tournament_template(id)
);

CREATE TABLE rule_set (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT,                         -- "Standard Singles No‑Legend"
    notes TEXT
);


CREATE TABLE rule (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    rule_set_id INTEGER NOT NULL,
    key TEXT NOT NULL,       -- e.g. 'battle_format', 'allow_legendary'
    value TEXT NOT NULL,     -- store as TEXT, cast as needed
    FOREIGN KEY (rule_set_id) REFERENCES rule_set(id)
);
/*  example rows:
    (rule_set_id=7,'battle_format','singles')
    (rule_set_id=7,'double_elimination','false')
    (rule_set_id=7,'allow_legendary','false')
    (rule_set_id=7,'field_policy','neutral_only')
    (rule_set_id=7,'max_team_size','6')
    (rule_set_id=7,'max_pokemon_level','100')
    (rule_set_id=7,'seeded','true')
*/

CREATE TABLE stage_template (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tournament_template_id INTEGER NOT NULL,
    seq INTEGER NOT NULL,              -- 1,2,3… order
    stage_type TEXT CHECK (
        stage_type IN ('round_robin','group','single_elim','double_elim','swiss')
    ),
    participants INTEGER,              -- expected entrants or NULL = auto
    groups INTEGER,                    -- for group stage
    best_of INTEGER DEFAULT 1,         -- Bo1, Bo3, Bo9…
    fixture_kind TEXT NOT NULL DEFAULT 'battle' CHECK (fixture_kind IN ('battle','tour')),
    rule_set_id INTEGER,               -- override / additive rules
    FOREIGN KEY (tournament_template_id) REFERENCES tournament_template(id),
    FOREIGN KEY (rule_set_id) REFERENCES rule_set(id)
);

/* For the live event → expanded from stage_template. */
CREATE TABLE stage_event (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tournament_event_id INTEGER NOT NULL,
    stage_template_id INTEGER NOT NULL,
    status TEXT CHECK(status IN ('pending','running','complete')) DEFAULT 'pending',
    FOREIGN KEY (tournament_event_id) REFERENCES tournament_event(id),
    FOREIGN KEY (stage_template_id)   REFERENCES stage_template(id)
);

CREATE TABLE qualification_rule (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tournament_template_id INTEGER NOT NULL,
    criterion_type TEXT CHECK (
        criterion_type IN ('badge','badge_count','min_rating','previous_winner','invite_only')
    ),
    value TEXT,      -- e.g. '8', '1500', '<other_tournament_id>'
    notes TEXT,
    FOREIGN KEY (tournament_template_id) REFERENCES tournament_template(id)
);

CREATE TABLE prize (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tournament_template_id INTEGER NOT NULL,
    position INTEGER NOT NULL,         -- 1 = Champion, 2 = Runner‑up …
    prize_type TEXT CHECK (
        prize_type IN ('cash','item','tournament_ticket','title','badge','custom')
    ),
    value TEXT,        -- json or simple ID (item_id, tournament_template_id)
    FOREIGN KEY (tournament_template_id) REFERENCES tournament_template(id)
);

/* Represents a participant in a tournament */
CREATE TABLE tournament_participant (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    stage_event_id INTEGER NOT NULL,
    seed INTEGER,
    FOREIGN KEY (stage_event_id) REFERENCES stage_event(id)
);

/* Represents a team member in a tournament, teams can have only 1 member representing a "participant" */
CREATE TABLE team_member (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    participant_id INTEGER NOT NULL,
    trainer_id INTEGER NOT NULL,
    FOREIGN KEY (participant_id) REFERENCES tournament_participant(id),
    FOREIGN KEY (trainer_id)     REFERENCES trainer(id)
);

CREATE TABLE pokemon_registration (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_member_id INTEGER NOT NULL,
    pokemon_id INTEGER NOT NULL,
    FOREIGN KEY (team_member_id) REFERENCES team_member(id),
    FOREIGN KEY (pokemon_id)     REFERENCES pokemon(id)
);

CREATE TABLE match (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    stage_event_id INTEGER NOT NULL,
    round INTEGER,
    participant_a_id INTEGER NOT NULL,
    participant_b_id INTEGER NOT NULL,
    stadium_id INTEGER,                  
    winner_id INTEGER,                    -- NULL until finished
    score_a INTEGER,                      -- Pokemon each side knocked out; NULL until finished
    score_b INTEGER,
    scheduled_at TEXT,
    field_id INTEGER,                     -- Fields enum value in the server; there is no field table
    FOREIGN KEY (stage_event_id)     REFERENCES stage_event(id),
    FOREIGN KEY (participant_a_id)   REFERENCES tournament_participant(id),
    FOREIGN KEY (participant_b_id)   REFERENCES tournament_participant(id),
    FOREIGN KEY (winner_id)          REFERENCES tournament_participant(id),
    FOREIGN KEY (stadium_id)        REFERENCES stadium(id)
);

CREATE TABLE badge (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT UNIQUE NOT NULL,     -- canonical slug, e.g. 'cascade_badge', 'indigo_conf_winner'
    name TEXT NOT NULL,            -- display name
    category TEXT NOT NULL CHECK (
        category IN ('gym','tournament','conference','league','honor','custom')
    ),
    region_id INTEGER,             -- NULL if global
    image TEXT,                    -- path / asset key
    description TEXT,
    tournament_template_id INTEGER,

    FOREIGN KEY (region_id)              REFERENCES region(id),
    FOREIGN KEY (tournament_template_id) REFERENCES tournament_template(id)
);

CREATE TABLE trainer_badge (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trainer_id INTEGER NOT NULL,
    badge_id   INTEGER NOT NULL,
    awarded_at TEXT NOT NULL DEFAULT (datetime('now')),
    source_event_id INTEGER, -- e.g. tournament_event.id where awarded; NULL if static grant
    notes TEXT,

    FOREIGN KEY (trainer_id)      REFERENCES trainer(id),
    FOREIGN KEY (badge_id)        REFERENCES badge(id),
    FOREIGN KEY (source_event_id) REFERENCES tournament_event(id)
);

CREATE TABLE event_template (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT UNIQUE,                                  -- 'gift_starter_kanto', 'league_match', ...
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK (
        type IN ('story','battle','gift_pokemon','tournament_ceremony','system')
    ),
    description TEXT,
    default_payload_json TEXT,                         -- per-type knobs (UI copy, images, etc.)
    auto_open_overlay BOOLEAN DEFAULT 1
);

CREATE TABLE event_instance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    template_id INTEGER, -- nullable
    type TEXT NOT NULL CHECK (
        type IN ('story','battle','gift_pokemon','tournament_ceremony','system')
    ),
    title TEXT NOT NULL,
    subtitle TEXT,
    status TEXT NOT NULL CHECK (
        status IN ('scheduled','active','resolved','canceled')
    ) DEFAULT 'scheduled',

    starts_at TEXT NOT NULL, -- when overlay should appear
    ends_at   TEXT, -- optional auto-expire
    priority  INTEGER DEFAULT 0, -- tie-breaker for overlay queue

    payload_json TEXT, -- freeform per type

    -- Soft links (optional; your engines read these if provided)
    match_id INTEGER,
    tournament_event_id INTEGER,
    gym_leader_id INTEGER,
    location_id INTEGER,
    region_id INTEGER,
    stadium_id INTEGER,

    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    resolved_at TEXT,

    FOREIGN KEY (template_id)          REFERENCES event_template(id),
    FOREIGN KEY (match_id)             REFERENCES match(id),
    FOREIGN KEY (tournament_event_id)  REFERENCES tournament_event(id),
    FOREIGN KEY (gym_leader_id)        REFERENCES gym_leader(id),
    FOREIGN KEY (location_id)          REFERENCES location(id),
    FOREIGN KEY (region_id)            REFERENCES region(id),
    FOREIGN KEY (stadium_id)           REFERENCES stadium(id)
);

CREATE TABLE event_option (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (                          -- UI hint
        kind IN ('choice','text','reward')
    ),
    label TEXT,                                         -- button label (for 'choice') or heading
    body TEXT,                                          -- rich text / markdown / story line
    sort_order INTEGER DEFAULT 0,
    conditions_json TEXT,                               -- optional gates (money >= X, etc.)
    effects_json TEXT,                                  -- optional effects on click (for 'choice') or immediate (for 'reward')

    FOREIGN KEY (event_id) REFERENCES event_instance(id)
);

CREATE TABLE event_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id INTEGER NOT NULL,
    at TEXT NOT NULL DEFAULT (datetime('now')),
    message TEXT NOT NULL,
    data_json TEXT,
    FOREIGN KEY (event_id) REFERENCES event_instance(id)
);

-- BEGIN TITLE HISTORY SCHEMA
CREATE TABLE title_scope (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK (kind IN ('elite_four','champion','grand_champion')),
    region_id INTEGER REFERENCES region(id),
    history_adopted INTEGER NOT NULL DEFAULT 0 CHECK (history_adopted IN (0,1)),
    CHECK ((kind = 'grand_champion' AND region_id IS NULL)
        OR (kind <> 'grand_champion' AND region_id IS NOT NULL))
);
CREATE UNIQUE INDEX title_scope_regional_idx ON title_scope(kind, region_id) WHERE region_id IS NOT NULL;
CREATE UNIQUE INDEX title_scope_global_idx ON title_scope(kind) WHERE region_id IS NULL;

CREATE TABLE title_reign (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    scope_id INTEGER NOT NULL REFERENCES title_scope(id),
    trainer_id INTEGER NOT NULL REFERENCES trainer(id),
    starts_on TEXT NOT NULL CHECK (length(starts_on) = 10 AND COALESCE(date(starts_on, '+0 days') = starts_on, 0)),
    ends_on TEXT CHECK (ends_on IS NULL OR (length(ends_on) = 10 AND COALESCE(date(ends_on, '+0 days') = ends_on, 0) AND ends_on > starts_on)),
    acquisition_tour_id INTEGER REFERENCES tour(id),
    ending_tour_id INTEGER REFERENCES tour(id),
    source_ref TEXT,
    notes TEXT
);
CREATE INDEX title_reign_scope_dates_idx ON title_reign(scope_id, starts_on, ends_on);
CREATE INDEX title_reign_trainer_dates_idx ON title_reign(trainer_id, starts_on, ends_on);
CREATE INDEX title_reign_acquisition_idx ON title_reign(acquisition_tour_id);
CREATE INDEX title_reign_ending_idx ON title_reign(ending_tour_id);

CREATE TABLE tour (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trainer_a_id INTEGER NOT NULL REFERENCES trainer(id),
    trainer_b_id INTEGER NOT NULL REFERENCES trainer(id),
    host_region_id INTEGER NOT NULL REFERENCES region(id),
    purpose TEXT NOT NULL CHECK (purpose IN ('title','friendly','cup')),
    contested_scope_id INTEGER REFERENCES title_scope(id),
    status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','ongoing','completed','canceled')),
    starts_on TEXT NOT NULL CHECK (length(starts_on) = 10 AND COALESCE(date(starts_on, '+0 days') = starts_on, 0)),
    ends_on TEXT CHECK (ends_on IS NULL OR (length(ends_on) = 10 AND COALESCE(date(ends_on, '+0 days') = ends_on, 0) AND ends_on >= starts_on)),
    winner_id INTEGER REFERENCES trainer(id),
    series_best_of INTEGER NOT NULL DEFAULT 3 CHECK (series_best_of = 3),
    battle_best_of INTEGER NOT NULL DEFAULT 9 CHECK (battle_best_of = 9),
    relative_strength TEXT NOT NULL DEFAULT 'even' CHECK (relative_strength IN ('even','slight','clear','overwhelming')),
    favored_trainer_id INTEGER REFERENCES trainer(id),
    parent_stage_event_id INTEGER REFERENCES stage_event(id),
    participant_a_id INTEGER REFERENCES tournament_participant(id),
    participant_b_id INTEGER REFERENCES tournament_participant(id),
    round INTEGER CHECK (round IS NULL OR (typeof(round) = 'integer' AND round > 0)),
    group_label TEXT,
    nickname TEXT,
    source_ref TEXT,
    notes TEXT,
    CHECK (trainer_a_id <> trainer_b_id),
    CHECK (winner_id IS NULL OR winner_id IN (trainer_a_id, trainer_b_id)),
    CHECK ((status = 'completed' AND winner_id IS NOT NULL AND ends_on IS NOT NULL)
        OR (status <> 'completed' AND winner_id IS NULL)),
    CHECK ((purpose = 'title' AND contested_scope_id IS NOT NULL)
        OR (purpose <> 'title' AND contested_scope_id IS NULL)),
    CHECK ((relative_strength = 'even' AND favored_trainer_id IS NULL)
        OR (relative_strength <> 'even' AND favored_trainer_id IS NOT NULL AND favored_trainer_id IN (trainer_a_id, trainer_b_id))),
    CHECK ((purpose = 'cup' AND parent_stage_event_id IS NOT NULL
            AND participant_a_id IS NOT NULL AND participant_b_id IS NOT NULL AND participant_a_id <> participant_b_id)
        OR (purpose <> 'cup' AND parent_stage_event_id IS NULL
            AND participant_a_id IS NULL AND participant_b_id IS NULL AND round IS NULL AND group_label IS NULL))
);
CREATE INDEX tour_host_dates_idx ON tour(host_region_id, starts_on);
CREATE INDEX tour_trainer_a_idx ON tour(trainer_a_id);
CREATE INDEX tour_trainer_b_idx ON tour(trainer_b_id);
CREATE INDEX tour_scope_idx ON tour(contested_scope_id);
CREATE INDEX tour_stage_idx ON tour(parent_stage_event_id);
CREATE INDEX tour_participant_a_idx ON tour(participant_a_id);
CREATE INDEX tour_participant_b_idx ON tour(participant_b_id);
CREATE INDEX tour_winner_idx ON tour(winner_id);
CREATE INDEX tour_favored_idx ON tour(favored_trainer_id);

CREATE TABLE tour_series (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tour_id INTEGER NOT NULL REFERENCES tour(id),
    ordinal INTEGER NOT NULL CHECK (typeof(ordinal) = 'integer' AND ordinal BETWEEN 1 AND 3),
    wins_a INTEGER NOT NULL DEFAULT 0 CHECK (typeof(wins_a) = 'integer' AND wins_a BETWEEN 0 AND 5),
    wins_b INTEGER NOT NULL DEFAULT 0 CHECK (typeof(wins_b) = 'integer' AND wins_b BETWEEN 0 AND 5),
    CHECK (NOT (wins_a = 5 AND wins_b = 5)),
    UNIQUE (tour_id, ordinal),
    UNIQUE (id, tour_id)
);

CREATE TABLE tour_stop (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tour_id INTEGER NOT NULL REFERENCES tour(id),
    ordinal INTEGER NOT NULL CHECK (typeof(ordinal) = 'integer' AND ordinal BETWEEN 1 AND 15),
    stadium_id INTEGER NOT NULL REFERENCES stadium(id),
    scheduled_on TEXT CHECK (scheduled_on IS NULL OR (length(scheduled_on) = 10 AND COALESCE(date(scheduled_on, '+0 days') = scheduled_on, 0))),
    venue_name TEXT NOT NULL CHECK (length(trim(venue_name)) > 0),
    city_name TEXT NOT NULL CHECK (length(trim(city_name)) > 0),
    capacity INTEGER CHECK (capacity IS NULL OR (typeof(capacity) = 'integer' AND capacity >= 0)),
    UNIQUE (tour_id, ordinal),
    UNIQUE (tour_id, scheduled_on),
    UNIQUE (id, tour_id)
);
CREATE INDEX tour_stop_stadium_idx ON tour_stop(stadium_id);

CREATE TABLE tour_battle (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tour_id INTEGER NOT NULL REFERENCES tour(id),
    series_id INTEGER NOT NULL,
    stop_id INTEGER NOT NULL,
    ordinal INTEGER NOT NULL CHECK (typeof(ordinal) = 'integer' AND ordinal BETWEEN 1 AND 9),
    daily_slot INTEGER NOT NULL CHECK (daily_slot IN (1,2)),
    winner_id INTEGER NOT NULL REFERENCES trainer(id),
    score_a INTEGER,
    score_b INTEGER,
    CHECK ((score_a IS NULL AND score_b IS NULL)
        OR (score_a IS NOT NULL AND score_b IS NOT NULL
            AND typeof(score_a) = 'integer' AND typeof(score_b) = 'integer'
            AND ((score_a = 6 AND score_b BETWEEN 0 AND 5) OR (score_b = 6 AND score_a BETWEEN 0 AND 5)))),
    FOREIGN KEY (series_id, tour_id) REFERENCES tour_series(id, tour_id),
    FOREIGN KEY (stop_id, tour_id) REFERENCES tour_stop(id, tour_id),
    UNIQUE (series_id, ordinal),
    UNIQUE (stop_id, daily_slot)
);
CREATE INDEX tour_battle_tour_idx ON tour_battle(tour_id);
CREATE INDEX tour_battle_winner_idx ON tour_battle(winner_id);
-- END TITLE HISTORY SCHEMA

-- BEGIN TOUR REIGN DRAFT SCHEMA
CREATE TABLE tour_reign_draft (
    tour_id INTEGER PRIMARY KEY REFERENCES tour(id),
    payload TEXT NOT NULL CHECK (json_valid(payload) AND length(payload) <= 1500000),
    updated_at TEXT NOT NULL
);
-- END TOUR REIGN DRAFT SCHEMA

PRAGMA user_version = 2;
