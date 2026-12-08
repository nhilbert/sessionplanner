-- Reading texts of a step (docs/concept.md, section 10, 2026-12-08): a list of texts for the participants to read,
-- each a title and Markdown. Additive: a step from before has none.
ALTER TABLE items ADD COLUMN readings TEXT NOT NULL DEFAULT '[]';
