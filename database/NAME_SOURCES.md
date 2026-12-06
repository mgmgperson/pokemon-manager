# Trainer-name reference sources

The application reads the local, Git-ignored `database/names.sqlite` as reference
data, not a save. Normal application connections remain read-only. Reference
maintenance requires a verified backup and disposable-copy rehearsal.

## Japanese surname expansion — November 26, 2026

Added surname vocabulary is derived from **JMnedict**, copyright James William
BREEN and the Electronic Dictionary Research and Development Group (EDRDG),
under **Creative Commons Attribution-ShareAlike 4.0**:

- [JMnedict/ENAMDICT documentation](https://www.edrdg.org/enamdict/enamdict_doc.html)
- [EDRDG licence and attribution conditions](https://www.edrdg.org/edrdg/licence.html)
- [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)
- [Source download](https://www.edrdg.org/pub/Nihongo/JMnedict.xml.gz)

Downloaded gzip SHA-256:
`9675d825c93a177a9a7e7117df217cc5ddbdc37e187ae3986f962aa78004873f`.

Modifications: extract surname-only translation groups from entries with kanji
spellings and hiragana readings; keep single-word romanized forms, remove
combining accent marks, deduplicate and select a reproducible subset. Mixed
classification groups, places and given-name-only groups are not imported.
No Markov-generated strings are included. Inclusion is not a demographic
frequency estimate or guarantee of geographic origin/cultural purity.

The added vocabulary extract is an adaptation under CC BY-SA 4.0. Preserve this
attribution and the source/licence links with redistributed extracts. This does
not reclassify copyright/licensing of pre-existing data from other sources.

The local manifest is
`.pm/population/worldwide-2036/name-reference-update/jp-surnames.json`.
It retains exact names and source hash. JP M/F now share 5,000 choices. Existing
names retain their larger original M/F weight; added names use weight 100.
These are selection weights, not counts of real people.

New source snapshots require explicit preparation, validation and review, not a
runtime download. Refresh any frozen population reference bindings without
rerolling their records. Already-running servers cache name lists and should
be restarted after reference maintenance.

## Original local reference restoration — November 27, 2026

`database/names2.sqlite` is an older, larger local source; raw CSVs remain under
`database/names/`. Its upstream provenance/licence is not conclusively identified.
JMnedict attribution above applies only to its added JP surname extract.

87,312 missing rows were restored into configured country/name-type M/F pools,
targeting 5,000 choices where available. Existing rows/weights and larger pools
are preserved. JP first names now have 3,747 M / 2,203 F choices; KR surnames
have 123 M / 65 F. Smaller pools are not padded with invented names. Candidates
are normalized/deduplicated and structurally checked; added weights retain
original counts. Generator/schema/regional weights are unchanged.

Exact source hash, rows, backup and verification are recorded locally under
`.pm/population/worldwide-2036/name-pool-restoration/`.

## Editorial sampling adjustment — November 27, 2026

After the author-approved second trainer batch was saved, 26 M/F surname weight
cells for the exact names Singh and Patel were reduced. Using that batch's
899-person region/gender mix as a benchmark, expected occurrences became about
one each (previously 3.08 / 1.88). No name was removed; positive integer weights
are retained. Kumar, Sharma, Shah, Gupta, Kaur and Verma were also checked but
already below the benchmark, so their weights remain unchanged. This is an
editorial preference, not a demographic correction, ethnicity classifier or hard
limit on future occurrence counts. Saved trainer names/OT names were not changed.

Exact changed cells, source/backup hashes and checks are recorded locally in
`.pm/population/worldwide-2036/surname-weight-tuning/`. Runtime caches require a
backend restart before UI generation uses the revised weights.
