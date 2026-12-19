-- The runtime line a review resolved for its package, as stack.runtime-supported resolves it (gate/runtime.go): the
-- runtime by Canyon's name for it (dotnet, node, php, python) and the line, a major or a major and minor. Both NULL when
-- the review resolved none; the preferences read answers them as runtimes_seen (contracts/routes.md; #400). Expand only.
ALTER TABLE runs ADD COLUMN runtime_family text, ADD COLUMN runtime_line text,
    ADD CONSTRAINT runs_runtime_line CHECK ((runtime_family IS NULL) = (runtime_line IS NULL) AND runtime_line ~ '^[0-9]+(\.[0-9]+)?$');
