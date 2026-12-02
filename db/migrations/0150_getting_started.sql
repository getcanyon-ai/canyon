-- Get started (big move C; contracts/routes.md, Getting started): each person's dismissal of their checklist, by subject,
-- and the org's "These are fine" on its rules. Expand only: a new table and a nullable column, so the release before reads
-- and writes as it did.
CREATE TABLE getting_started_dismissed (
    subject      text PRIMARY KEY,
    dismissed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE org_preferences ADD COLUMN rules_checked_at timestamptz;
