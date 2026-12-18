-- A day's title (docs/concept.md, section 10, 2026-12-18): what the day is about, in a few words, under its date.
-- Additive: a day from before has none.
ALTER TABLE days ADD COLUMN title TEXT NOT NULL DEFAULT '';
