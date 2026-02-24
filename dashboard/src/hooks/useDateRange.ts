import { useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { type DateRange, createDateRange } from '../components/DateRangePicker';

const DEFAULT_DAYS = 30;

function parseDateParam(param: string | null): Date | null {
  if (!param) return null;
  const date = new Date(param);
  return isNaN(date.getTime()) ? null : date;
}

function formatDateParam(date: Date): string {
  return date.toISOString().split('T')[0];
}

export function useDateRange(defaultDays: number = DEFAULT_DAYS) {
  const [searchParams, setSearchParams] = useSearchParams();

  // Initialize from URL params or default
  const initializeRange = useCallback((): DateRange => {
    const startParam = parseDateParam(searchParams.get('start'));
    const endParam = parseDateParam(searchParams.get('end'));

    if (startParam && endParam) {
      const start = new Date(startParam);
      start.setHours(0, 0, 0, 0);
      const end = new Date(endParam);
      end.setHours(23, 59, 59, 999);

      // Calculate days difference for label
      const daysDiff = Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));

      return {
        start,
        end,
        label: daysDiff === 1 ? 'Today' :
               daysDiff === 7 ? 'Last 7 days' :
               daysDiff === 30 ? 'Last 30 days' :
               daysDiff === 90 ? 'Last 90 days' :
               `${formatDateParam(start)} - ${formatDateParam(end)}`,
      };
    }

    return createDateRange(defaultDays);
  }, [searchParams, defaultDays]);

  const [dateRange, setDateRange] = useState<DateRange>(initializeRange);

  // Update URL params when date range changes
  useEffect(() => {
    const newParams = new URLSearchParams(searchParams);
    newParams.set('start', formatDateParam(dateRange.start));
    newParams.set('end', formatDateParam(dateRange.end));
    setSearchParams(newParams, { replace: true });
  }, [dateRange, setSearchParams, searchParams]);

  const setRange = useCallback((range: DateRange) => {
    setDateRange(range);
  }, []);

  // Helper to get previous period for comparison
  const getPreviousPeriod = useCallback((): DateRange => {
    const duration = dateRange.end.getTime() - dateRange.start.getTime();
    const previousEnd = new Date(dateRange.start.getTime() - 1);
    previousEnd.setHours(23, 59, 59, 999);
    const previousStart = new Date(previousEnd.getTime() - duration);
    previousStart.setHours(0, 0, 0, 0);

    return {
      start: previousStart,
      end: previousEnd,
      label: 'Previous period',
    };
  }, [dateRange]);

  return {
    dateRange,
    setDateRange: setRange,
    previousPeriod: getPreviousPeriod(),
    daysInRange: Math.ceil((dateRange.end.getTime() - dateRange.start.getTime()) / (1000 * 60 * 60 * 24)),
  };
}

export default useDateRange;
