package runs

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"github.com/getcanyon-ai/canyon/executor"
)

// StackName is an app's stack as the project reads it (contracts/routes.md, the project's stack; #283): the language
// of the first of the buildpacks a build ran that Canyon's table knows (executor/buildpacks.json), or Static site for
// a web server, then " · Postgres" with a ready postgres resource; "" where the table knows none of them.
func StackName(ids []string, postgres bool) string {
	b, ok := executor.FirstKnown(ids)
	if !ok {
		return ""
	}
	name := b.Language
	if b.Static {
		name = "Static site"
	}
	if postgres {
		name += " · Postgres"
	}
	return name
}

// writeStackTx writes the app's stack from its newest deploy row, in the transaction that wrote that row: the
// buildpacks recorded for that row's image and whether its environment has a ready postgres resource.
func writeStackTx(ctx context.Context, tx pgx.Tx, project string) error {
	var raw []byte
	var postgres bool
	err := tx.QueryRow(ctx, `SELECT d.buildpacks, EXISTS (SELECT 1 FROM resources r WHERE r.project_id = d.project_id AND r.env = d.env AND r.type = 'postgres' AND r.state = 'ready')
		FROM deploys d WHERE d.project_id = $1 ORDER BY d.deployed_at DESC, d.env LIMIT 1`, project).Scan(&raw, &postgres)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	ids, _ := buildpackIDs(raw) // none recorded, or a list that doesn't read: no stack
	_, err = tx.Exec(ctx, "UPDATE projects SET stack = $2 WHERE id = $1", project, StackName(ids, postgres))
	return err
}
