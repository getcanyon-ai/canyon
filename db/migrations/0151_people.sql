-- Who signed in, by address, for Settings › People (contracts/routes.md, People; big move C): written at each sign-in,
-- never at a token's refresh. Filled now from the sessions still live: an address whose sessions had all expired reads as
-- never signed in until it signs in again. Expand only.
CREATE TABLE people (
    email             text PRIMARY KEY,
    subject           text NOT NULL,
    display           text NOT NULL DEFAULT '',
    last_signed_in_at timestamptz NOT NULL,
    claimed_admin     boolean NOT NULL DEFAULT false,
    claimed_responder boolean NOT NULL DEFAULT false
);
INSERT INTO people (email, subject, display, last_signed_in_at, claimed_admin, claimed_responder)
SELECT DISTINCT ON (lower(email)) lower(email), actor_subject, actor_display, created_at, claimed_admin, claimed_responder
FROM sessions WHERE actor_kind = 'person' AND email <> ''
ORDER BY lower(email), created_at DESC;
