import React, { useState, useCallback } from 'react';

// Filter types
export type FilterType = 'text' | 'select' | 'date' | 'dateRange' | 'number' | 'numberRange';

export interface FilterOption {
  value: string;
  label: string;
}

export interface Column<T> {
  key: string;
  header: string;
  render?: (item: T) => React.ReactNode;
  className?: string;
  sortable?: boolean;
  sortKey?: string; // Custom key for sorting (defaults to key)
  filterable?: boolean;
  filterType?: FilterType;
  filterOptions?: FilterOption[];
  filterPlaceholder?: string;
}

export interface FilterValue {
  text?: string;
  select?: string;
  date?: string;
  dateFrom?: string;
  dateTo?: string;
  numberMin?: number;
  numberMax?: number;
}

export interface DataTableProps<T> {
  columns: Column<T>[];
  data: T[];
  keyField: keyof T;
  onRowClick?: (item: T) => void;
  isLoading?: boolean;
  emptyMessage?: string;
  emptyIcon?: React.ReactNode;
  // Sorting props
  sortable?: boolean;
  sortField?: string;
  sortDirection?: 'asc' | 'desc';
  onSort?: (field: string, direction: 'asc' | 'desc') => void;
  // Filtering props
  filters?: Record<string, FilterValue>;
  onFilterChange?: (filters: Record<string, FilterValue>) => void;
  showFilters?: boolean;
}

// Sort indicator icons
const SortIndicator = ({ direction }: { direction?: 'asc' | 'desc' }) => (
  <span className="ml-1 inline-flex flex-col">
    <svg
      className={`w-3 h-3 -mb-1 ${direction === 'asc' ? 'text-blue-500' : 'text-gray-300 dark:text-gray-600'}`}
      fill="currentColor"
      viewBox="0 0 20 20"
    >
      <path d="M5 12l5-5 5 5H5z" />
    </svg>
    <svg
      className={`w-3 h-3 ${direction === 'desc' ? 'text-blue-500' : 'text-gray-300 dark:text-gray-600'}`}
      fill="currentColor"
      viewBox="0 0 20 20"
    >
      <path d="M5 8l5 5 5-5H5z" />
    </svg>
  </span>
);

// Text filter component
const TextFilter = ({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) => (
  <input
    type="text"
    value={value}
    onChange={(e) => onChange(e.target.value)}
    placeholder={placeholder || 'Filter...'}
    className="w-full px-2 py-1 text-[13px] border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-[#2c2c2e] text-gray-900 dark:text-gray-100 placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-1 focus:ring-blue-500/50"
  />
);

// Select filter component
const SelectFilter = ({
  value,
  options,
  onChange,
  placeholder,
}: {
  value: string;
  options: FilterOption[];
  onChange: (value: string) => void;
  placeholder?: string;
}) => (
  <select
    value={value}
    onChange={(e) => onChange(e.target.value)}
    className="w-full px-2 py-1 text-[13px] border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-[#2c2c2e] text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-1 focus:ring-blue-500/50"
  >
    <option value="">{placeholder || 'All'}</option>
    {options.map((opt) => (
      <option key={opt.value} value={opt.value}>
        {opt.label}
      </option>
    ))}
  </select>
);

// Date filter component
const DateFilter = ({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) => (
  <input
    type="date"
    value={value}
    onChange={(e) => onChange(e.target.value)}
    className="w-full px-2 py-1 text-[13px] border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-[#2c2c2e] text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-1 focus:ring-blue-500/50"
  />
);

// Date range filter component
const DateRangeFilter = ({
  valueFrom,
  valueTo,
  onChange,
}: {
  valueFrom: string;
  valueTo: string;
  onChange: (from: string, to: string) => void;
}) => (
  <div className="flex flex-col sm:flex-row gap-1">
    <input
      type="date"
      value={valueFrom}
      onChange={(e) => onChange(e.target.value, valueTo)}
      placeholder="From"
      className="w-full sm:w-1/2 px-2 py-1 text-[13px] border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-[#2c2c2e] text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-1 focus:ring-blue-500/50"
    />
    <input
      type="date"
      value={valueTo}
      onChange={(e) => onChange(valueFrom, e.target.value)}
      placeholder="To"
      className="w-full sm:w-1/2 px-2 py-1 text-[13px] border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-[#2c2c2e] text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-1 focus:ring-blue-500/50"
    />
  </div>
);

// Number range filter component
const NumberRangeFilter = ({
  valueMin,
  valueMax,
  onChange,
}: {
  valueMin: number | undefined;
  valueMax: number | undefined;
  onChange: (min: number | undefined, max: number | undefined) => void;
}) => (
  <div className="flex flex-col sm:flex-row gap-1">
    <input
      type="number"
      value={valueMin ?? ''}
      onChange={(e) => onChange(e.target.value ? Number(e.target.value) : undefined, valueMax)}
      placeholder="Min"
      className="w-full sm:w-1/2 px-2 py-1 text-[13px] border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-[#2c2c2e] text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-1 focus:ring-blue-500/50"
    />
    <input
      type="number"
      value={valueMax ?? ''}
      onChange={(e) => onChange(valueMin, e.target.value ? Number(e.target.value) : undefined)}
      placeholder="Max"
      className="w-full sm:w-1/2 px-2 py-1 text-[13px] border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-[#2c2c2e] text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-1 focus:ring-blue-500/50"
    />
  </div>
);

export default function DataTable<T extends Record<string, any>>({
  columns,
  data,
  keyField,
  onRowClick,
  isLoading,
  emptyMessage = 'No data found',
  emptyIcon,
  sortable = false,
  sortField,
  sortDirection,
  onSort,
  filters = {},
  onFilterChange,
  showFilters = false,
}: DataTableProps<T>) {
  const [localFilters, setLocalFilters] = useState<Record<string, FilterValue>>(filters);

  const hasFilters = columns.some((col) => col.filterable);
  const shouldShowFilters = showFilters && hasFilters;

  const handleSort = useCallback(
    (column: Column<T>) => {
      if (!sortable || !column.sortable || !onSort) return;

      const key = column.sortKey || column.key;
      const newDirection =
        sortField === key && sortDirection === 'asc' ? 'desc' : 'asc';
      onSort(key, newDirection);
    },
    [sortable, sortField, sortDirection, onSort]
  );

  const handleFilterChange = useCallback(
    (key: string, value: FilterValue) => {
      const newFilters = { ...localFilters, [key]: value };
      setLocalFilters(newFilters);
      onFilterChange?.(newFilters);
    },
    [localFilters, onFilterChange]
  );

  const renderFilter = (column: Column<T>) => {
    if (!column.filterable) return null;

    const key = column.key;
    const filterValue = localFilters[key] || {};

    switch (column.filterType) {
      case 'text':
        return (
          <TextFilter
            value={filterValue.text || ''}
            onChange={(text) => handleFilterChange(key, { ...filterValue, text })}
            placeholder={column.filterPlaceholder}
          />
        );
      case 'select':
        return (
          <SelectFilter
            value={filterValue.select || ''}
            options={column.filterOptions || []}
            onChange={(select) => handleFilterChange(key, { ...filterValue, select })}
            placeholder={column.filterPlaceholder}
          />
        );
      case 'date':
        return (
          <DateFilter
            value={filterValue.date || ''}
            onChange={(date) => handleFilterChange(key, { ...filterValue, date })}
          />
        );
      case 'dateRange':
        return (
          <DateRangeFilter
            valueFrom={filterValue.dateFrom || ''}
            valueTo={filterValue.dateTo || ''}
            onChange={(dateFrom, dateTo) =>
              handleFilterChange(key, { ...filterValue, dateFrom, dateTo })
            }
          />
        );
      case 'number':
        return (
          <NumberRangeFilter
            valueMin={filterValue.numberMin}
            valueMax={filterValue.numberMax}
            onChange={(numberMin, numberMax) =>
              handleFilterChange(key, { ...filterValue, numberMin, numberMax })
            }
          />
        );
      case 'numberRange':
        return (
          <NumberRangeFilter
            valueMin={filterValue.numberMin}
            valueMax={filterValue.numberMax}
            onChange={(numberMin, numberMax) =>
              handleFilterChange(key, { ...filterValue, numberMin, numberMax })
            }
          />
        );
      default:
        return (
          <TextFilter
            value={filterValue.text || ''}
            onChange={(text) => handleFilterChange(key, { ...filterValue, text })}
            placeholder={column.filterPlaceholder}
          />
        );
    }
  };

  if (isLoading) {
    return (
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm overflow-hidden">
        <div className="p-6 md:p-12 text-center">
          <div className="w-10 h-10 mx-auto mb-4">
            <div className="w-full h-full rounded-full border-2 border-gray-200 dark:border-gray-700 border-t-blue-500 animate-spin" />
          </div>
          <p className="text-[15px] text-gray-500 dark:text-gray-400">Loading...</p>
        </div>
      </div>
    );
  }

  if (data.length === 0) {
    return (
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm overflow-hidden">
        <div className="p-6 md:p-12 text-center">
          {emptyIcon || (
            <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-gray-100 dark:bg-white/5 flex items-center justify-center">
              <svg className="w-8 h-8 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5m6 4.125l2.25 2.25m0 0l2.25 2.25M12 13.875l2.25-2.25M12 13.875l-2.25 2.25M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z" />
              </svg>
            </div>
          )}
          <p className="text-[15px] font-medium text-gray-900 dark:text-white">{emptyMessage}</p>
          <p className="mt-1 text-[13px] text-gray-500 dark:text-gray-400">
            Check back later or adjust your filters
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm overflow-hidden">
      <div className="overflow-x-auto">
        <table className="min-w-full">
          <thead>
            <tr className="border-b border-gray-100 dark:border-white/[0.08]">
              {columns.map((col) => {
                const isSortable = sortable && col.sortable;
                const sortKey = col.sortKey || col.key;
                const isCurrentSort = sortField === sortKey;

                return (
                  <th
                    key={col.key}
                    onClick={() => isSortable && handleSort(col)}
                    className={`px-3 py-3 md:px-6 md:py-4 text-left text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider ${
                      col.className || ''
                    } ${isSortable ? 'cursor-pointer hover:bg-gray-50 dark:hover:bg-white/[0.02] select-none' : ''}`}
                  >
                    <div className="flex items-center">
                      {col.header}
                      {isSortable && (
                        <SortIndicator
                          direction={isCurrentSort ? sortDirection : undefined}
                        />
                      )}
                    </div>
                  </th>
                );
              })}
            </tr>
            {shouldShowFilters && (
              <tr className="border-b border-gray-100 dark:border-white/[0.08] bg-gray-50/50 dark:bg-white/[0.02]">
                {columns.map((col) => (
                  <th key={`filter-${col.key}`} className="px-3 py-2 md:px-6">
                    {renderFilter(col)}
                  </th>
                ))}
              </tr>
            )}
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-white/[0.08]">
            {data.map((item) => (
              <tr
                key={String(item[keyField])}
                onClick={() => onRowClick?.(item)}
                className={`${
                  onRowClick
                    ? 'cursor-pointer hover:bg-gray-50 dark:hover:bg-white/[0.02] transition-colors'
                    : ''
                }`}
              >
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className={`px-3 py-3 md:px-6 md:py-4 whitespace-nowrap text-[14px] text-gray-900 dark:text-gray-100 ${
                      col.className || ''
                    }`}
                  >
                    {col.render ? col.render(item) : item[col.key]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// Export filter components for use elsewhere
export { TextFilter, SelectFilter, DateFilter, DateRangeFilter, NumberRangeFilter };
