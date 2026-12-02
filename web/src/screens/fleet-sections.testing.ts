import type { FleetPage, FleetRow } from "../api";
import { GROUP_KEYS, GROUPS, type Group } from "./FleetHealth";

// The fleet read as the server answers its sections (contracts/routes.md, the fleet read), for the tests' fake servers:
// sections=true each group's rows read whole of its states, its first `limit`, then under scope=team the rows read at
// viewer as shared; group= one group's rows; scope=shared the rows read at viewer. A page all of one group keeps its own
// total, so a test can say a section holds more than it lists. Anything else is answered as it came.
export function sectioned<T>(page: T, query: URLSearchParams | string): T {
  const asked = typeof query === "string" ? new URL(query, "http://canyon").searchParams : query;
  if (typeof page !== "object" || page === null || !("apps" in page)) return page;
  const whole = page as unknown as FleetPage;
  const of = (group: Group | "shared") => whole.apps.filter((app) => (group === "shared" ? app.access.level === "viewer"
    : "last_run" in app && (GROUPS[group] as readonly string[]).includes((app as FleetRow).status?.state ?? "")));
  const totalOf = (apps: unknown[]) => (apps.length > 0 && apps.length === whole.apps.length ? whole.total : apps.length);
  if (asked.get("sections") === "true") {
    const limit = Number(asked.get("limit") ?? 50);
    const groups: (Group | "shared")[] = [...GROUP_KEYS, ...(asked.get("scope") === "team" ? ["shared" as const] : [])];
    const sections = groups.map((group) => { const apps = of(group); return { group, total: totalOf(apps), apps: apps.slice(0, limit) }; });
    return { ...whole, apps: [], page: null, next: null, total: sections.reduce((n, one) => n + one.total, 0), sections } as T;
  }
  const group = (asked.get("group") as Group | null) ?? (asked.get("scope") === "shared" ? "shared" : null);
  if (group === null) return page;
  const apps = of(group);
  return { ...whole, apps, total: totalOf(apps), page: 1 } as T;
}
