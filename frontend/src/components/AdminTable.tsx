import type { ReactNode } from "react";
import { nextSort, type SortDir, type TableSort } from "../lib/tableSort";

interface SortableThProps<K extends string> {
  sortKey: K;
  sort: TableSort<K>;
  onSort: (sort: TableSort<K>) => void;
  /** Where the first click on this column starts. */
  firstDir?: SortDir;
  className?: string;
  children: ReactNode;
}

/** A column heading that sorts its table. A real button, so the keyboard can too. */
export function SortableTh<K extends string>({
  sortKey,
  sort,
  onSort,
  firstDir = "asc",
  className,
  children,
}: SortableThProps<K>) {
  const active = sort.key === sortKey;
  const ascending = active ? sort.dir === "asc" : firstDir === "asc";
  return (
    <th
      className={className}
      aria-sort={active ? (ascending ? "ascending" : "descending") : undefined}
    >
      <button
        type="button"
        className="sort-btn"
        onClick={() => onSort(nextSort(sort, sortKey, firstDir))}
      >
        {children}
        {/* Always takes its space, so the columns don't shift with the sort. */}
        <span aria-hidden="true" className={active ? undefined : "invisible"}>
          {ascending ? "▴" : "▾"}
        </span>
      </button>
    </th>
  );
}

interface TableSearchProps {
  value: string;
  onChange: (value: string) => void;
  /** Says what is searched; placeholder and accessible name. */
  label: string;
}

export function TableSearch({ value, onChange, label }: TableSearchProps) {
  return (
    <input
      type="search"
      className="table-search"
      placeholder={label}
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

interface FilterToggleProps<T extends string> {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}

export function FilterToggle<T extends string>({
  label,
  options,
  value,
  onChange,
}: FilterToggleProps<T>) {
  return (
    <div className="lb-toggle" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={`lb-toggle-btn${option.value === value ? " active" : ""}`}
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
