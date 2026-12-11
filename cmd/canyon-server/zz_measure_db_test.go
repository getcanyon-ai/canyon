package main

import (
	"slices"
	"testing"
	"time"
)

// A measurement, not a check: it fails to print. The statements of a fleet read after its needs, before #95 (count,
// page, tiles, each running the derivation) and after (one statement over its fleet materialised), on 500 needy apps.
func TestZZMeasureFleetRead(t *testing.T) {
	pool, ctx, _, _, _ := needyHost(t)
	seedNeedy(t, ctx, pool, 1, 500)
	if _, err := pool.Exec(ctx, "ANALYZE"); err != nil {
		t.Fatal(err)
	}
	caller := []any{"dana@meridian.example", []string{"", "sub-dana"}, []string{}, true}
	filters := []any{"", "", "", "", "", "", nil, "", "", "", []string{}}
	sorted := []any{[]string{}, []int{}, noNeed, 0, time.Time{}, ""}
	oldCount := fleetDerivation + `SELECT count(*) FROM fleet ` + fleetWhere
	oldPage := fleetDerivation + `SELECT ` + fleetRowCols + "\nFROM fleet\n" + `LEFT JOIN unnest($16::text[], $17::int[]) AS need(app, top) ON need.app = fleet.id
` + fleetWhere + `  AND ($21::text = '' OR (` + riskOrder + `) > ($18::int, $19::int, $20::timestamptz, $21))
ORDER BY ` + riskOrder + ` LIMIT $22 OFFSET $23`
	oldTiles := fleetDerivation + fleetTilesSQL
	run := func(sql string, args ...any) time.Duration {
		at := time.Now()
		rows, err := pool.Query(ctx, sql, args...)
		if err != nil {
			t.Fatal(err)
		}
		n := 0
		for rows.Next() {
			n++
		}
		if rows.Err() != nil {
			t.Fatal(rows.Err())
		}
		return time.Since(at)
	}
	median := func(d []time.Duration) time.Duration { slices.Sort(d); return d[len(d)/2] }
	var facts, before, after []time.Duration
	for range 9 {
		facts = append(facts, run(needFactsSQL, slices.Concat(caller, []any{""})...))
		before = append(before, run(oldCount, slices.Concat(caller, filters)...)+
			run(oldPage, slices.Concat(caller, filters, sorted, []any{51, 0})...)+
			run(oldTiles, caller...))
		after = append(after, run(fleetSorts["risk"], slices.Concat(caller, filters, sorted, []any{50, 0})...))
	}
	t.Errorf("measure, 500 needy apps, median of 9: needs facts %v; count+page+tiles before %v (three statements), after %v (one)",
		median(facts), median(before), median(after))
}
