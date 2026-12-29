/**
 * Sorting and searching for the Admin tab's tables.
 *
 * Pure helpers only - no DB calls, no React.
 */
import { normalizeForSearch } from "./playerSearch";

export type SortDir = "asc" | "desc";
export interface TableSort<K extends string> {
  key: K;
  dir: SortDir;
}

/**
 * The sort after a click on a column: the sorted one flips, another starts in
 * `firstDir` - ascending for names, descending where the top is what you're
 * after (most matches, latest date).
 */
export function nextSort<K extends string>(
  sort: TableSort<K>,
  key: K,
  firstDir: SortDir,
): TableSort<K> {
  if (sort.key !== key) return { key, dir: firstDir };
  return { key, dir: sort.dir === "asc" ? "desc" : "asc" };
}

/** Whether any of the texts contains the query, ignoring case and accents. */
export function matchesSearch(
  query: string,
  texts: (string | null | undefined)[],
): boolean {
  const q = normalizeForSearch(query);
  return !q || texts.some((text) => !!text && normalizeForSearch(text).includes(q));
}
