import { useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { getModerationActions, getModerators } from '../../api/client';
import DataTable, { type Column, type FilterValue } from '../DataTable';
import {
  ClockIcon,
  NoSymbolIcon,
  ExclamationTriangleIcon,
  ArrowRightOnRectangleIcon,
  SpeakerXMarkIcon,
  ShieldCheckIcon,
} from './icons';

export default function ActionsTab({ botId }: { botId: string | undefined }) {
  const [searchParams, setSearchParams] = useSearchParams();

  // Parse URL params
  const params = useMemo(() => ({
    sortField: searchParams.get('sortField') || 'created_at',
    sortDirection: (searchParams.get('sortDirection') || 'desc') as 'asc' | 'desc',
    actionType: searchParams.get('actionType') || '',
    moderatorId: searchParams.get('moderatorId') || '',
    dateFrom: searchParams.get('dateFrom') || '',
    dateTo: searchParams.get('dateTo') || '',
    userSearch: searchParams.get('userSearch') || '',
    page: parseInt(searchParams.get('actionsPage') || '1'),
  }), [searchParams]);

  const limit = 25;
  const offset = (params.page - 1) * limit;

  // Update URL params helper
  const updateParams = useCallback((updates: Record<string, string | number | undefined>) => {
    const newParams = new URLSearchParams(searchParams);
    Object.entries(updates).forEach(([key, value]) => {
      if (value !== undefined && value !== '' && value !== 0) {
        newParams.set(key, String(value));
      } else {
        newParams.delete(key);
      }
    });
    setSearchParams(newParams, { replace: true });
  }, [searchParams, setSearchParams]);

  // Fetch moderators for filter dropdown
  const { data: moderatorsData } = useQuery({
    queryKey: ['moderators', botId],
    queryFn: getModerators,
    enabled: !!botId,
  });

  // Fetch actions with filters
  const { data, isLoading } = useQuery({
    queryKey: ['moderation-actions', params, botId],
    queryFn: () => getModerationActions({
      limit,
      offset,
      actionType: params.actionType || undefined,
      moderatorId: params.moderatorId ? parseInt(params.moderatorId) : undefined,
      dateFrom: params.dateFrom || undefined,
      dateTo: params.dateTo || undefined,
      userSearch: params.userSearch || undefined,
      sortField: params.sortField,
      sortDirection: params.sortDirection,
    }),
    enabled: !!botId,
  });

  const actions = data?.actions || [];
  const total = data?.total || 0;
  const totalPages = Math.ceil(total / limit);

  // Handlers
  const handleSort = useCallback((field: string, direction: 'asc' | 'desc') => {
    updateParams({ sortField: field, sortDirection: direction, actionsPage: 1 });
  }, [updateParams]);

  const handleFilterChange = useCallback((filters: Record<string, FilterValue>) => {
    const updates: Record<string, string | undefined> = { actionsPage: '1' };
    if (filters.type?.select !== undefined) updates.actionType = filters.type.select;
    if (filters.moderator?.select !== undefined) updates.moderatorId = filters.moderator.select;
    if (filters.date?.dateFrom !== undefined) updates.dateFrom = filters.date.dateFrom;
    if (filters.date?.dateTo !== undefined) updates.dateTo = filters.date.dateTo;
    if (filters.user?.text !== undefined) updates.userSearch = filters.user.text;
    updateParams(updates);
  }, [updateParams]);

  const handlePageChange = useCallback((newPage: number) => {
    updateParams({ actionsPage: newPage });
  }, [updateParams]);

  const clearFilters = useCallback(() => {
    updateParams({
      actionType: undefined,
      moderatorId: undefined,
      dateFrom: undefined,
      dateTo: undefined,
      userSearch: undefined,
      actionsPage: undefined,
    });
  }, [updateParams]);

  // Check if any filters are active
  const hasActiveFilters = !!(params.actionType || params.moderatorId || params.dateFrom || params.dateTo || params.userSearch);

  // Action type options
  const actionTypeOptions = [
    { value: 'ban', label: 'Ban' },
    { value: 'warning', label: 'Warning' },
    { value: 'kick', label: 'Kick' },
    { value: 'mute', label: 'Mute' },
  ];

  // Moderator options
  const moderatorOptions = (moderatorsData?.moderators || []).map((m: any) => ({
    value: String(m.id),
    label: m.alias || `ID: ${m.id}`,
  }));

  // Helper functions for styling
  const getActionIcon = (type: string) => {
    switch (type) {
      case 'ban':
        return <NoSymbolIcon />;
      case 'warning':
        return <ExclamationTriangleIcon />;
      case 'kick':
        return <ArrowRightOnRectangleIcon />;
      case 'mute':
        return <SpeakerXMarkIcon />;
      default:
        return <ShieldCheckIcon />;
    }
  };

  const getActionStyles = (type: string) => {
    switch (type) {
      case 'ban':
        return 'bg-red-100 dark:bg-red-500/20 text-red-700 dark:text-red-400';
      case 'warning':
        return 'bg-orange-100 dark:bg-orange-500/20 text-orange-700 dark:text-orange-400';
      case 'kick':
        return 'bg-yellow-100 dark:bg-yellow-500/20 text-yellow-700 dark:text-yellow-400';
      case 'mute':
        return 'bg-purple-100 dark:bg-purple-500/20 text-purple-700 dark:text-purple-400';
      default:
        return 'bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-400';
    }
  };

  // Columns definition
  const columns: Column<any>[] = [
    {
      key: 'type',
      header: 'Type',
      sortable: true,
      sortKey: 'type',
      filterable: true,
      filterType: 'select',
      filterOptions: actionTypeOptions,
      render: (action) => (
        <div className="flex items-center gap-2">
          <div className={`w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 ${getActionStyles(action.type)}`}>
            {getActionIcon(action.type)}
          </div>
          <span className={`px-2 py-0.5 text-[12px] font-medium rounded-full capitalize ${getActionStyles(action.type)}`}>
            {action.type}
          </span>
        </div>
      ),
    },
    {
      key: 'user',
      header: 'User',
      sortable: true,
      sortKey: 'user_alias',
      filterable: true,
      filterType: 'text',
      filterPlaceholder: 'Search user...',
      render: (action) => (
        <span className="font-medium text-gray-900 dark:text-white">
          {action.userAlias || 'Unknown'}
        </span>
      ),
    },
    {
      key: 'reason',
      header: 'Reason',
      className: 'max-w-xs',
      render: (action) => (
        <span className="text-gray-600 dark:text-gray-400 truncate block max-w-xs" title={action.reason}>
          {action.reason || '-'}
        </span>
      ),
    },
    {
      key: 'moderator',
      header: 'Moderator',
      sortable: true,
      sortKey: 'moderator_alias',
      filterable: true,
      filterType: 'select',
      filterOptions: moderatorOptions,
      render: (action) => (
        <span className="text-gray-600 dark:text-gray-400">
          {action.moderatorAlias || 'System'}
        </span>
      ),
    },
    {
      key: 'date',
      header: 'Date',
      sortable: true,
      sortKey: 'created_at',
      filterable: true,
      filterType: 'dateRange',
      render: (action) => (
        <span className="text-gray-500 dark:text-gray-400 text-[13px]">
          {new Date(action.createdAt).toLocaleString()}
        </span>
      ),
    },
  ];

  // Build current filters for DataTable
  const currentFilters: Record<string, FilterValue> = {
    type: { select: params.actionType },
    user: { text: params.userSearch },
    moderator: { select: params.moderatorId },
    date: { dateFrom: params.dateFrom, dateTo: params.dateTo },
  };

  return (
    <div className="space-y-4">
      {/* Active Filters Summary */}
      {hasActiveFilters && (
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[13px] text-gray-500 dark:text-gray-400">Filters:</span>
          {params.actionType && (
            <span className="inline-flex items-center gap-1 px-2 py-1 bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-300 rounded-lg text-[12px]">
              Type: {params.actionType}
              <button
                onClick={() => updateParams({ actionType: undefined, actionsPage: 1 })}
                className="hover:text-blue-900 dark:hover:text-blue-100"
              >
                x
              </button>
            </span>
          )}
          {params.moderatorId && (
            <span className="inline-flex items-center gap-1 px-2 py-1 bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-300 rounded-lg text-[12px]">
              Moderator: {moderatorOptions.find((m: any) => m.value === params.moderatorId)?.label || params.moderatorId}
              <button
                onClick={() => updateParams({ moderatorId: undefined, actionsPage: 1 })}
                className="hover:text-blue-900 dark:hover:text-blue-100"
              >
                x
              </button>
            </span>
          )}
          {params.userSearch && (
            <span className="inline-flex items-center gap-1 px-2 py-1 bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-300 rounded-lg text-[12px]">
              User: {params.userSearch}
              <button
                onClick={() => updateParams({ userSearch: undefined, actionsPage: 1 })}
                className="hover:text-blue-900 dark:hover:text-blue-100"
              >
                x
              </button>
            </span>
          )}
          {(params.dateFrom || params.dateTo) && (
            <span className="inline-flex items-center gap-1 px-2 py-1 bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-300 rounded-lg text-[12px]">
              Date: {params.dateFrom || '...'} - {params.dateTo || '...'}
              <button
                onClick={() => updateParams({ dateFrom: undefined, dateTo: undefined, actionsPage: 1 })}
                className="hover:text-blue-900 dark:hover:text-blue-100"
              >
                x
              </button>
            </span>
          )}
          <button
            onClick={clearFilters}
            className="text-[12px] text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 underline"
          >
            Clear all
          </button>
        </div>
      )}

      {/* Results count */}
      <div className="flex items-center justify-between">
        <p className="text-[13px] text-gray-500 dark:text-gray-400">
          {total} action{total !== 1 ? 's' : ''} found
        </p>
        <button
          onClick={() => updateParams({})}
          className="text-[13px] text-blue-600 dark:text-blue-400 hover:underline"
        >
          Show filters
        </button>
      </div>

      {/* Data Table */}
      <DataTable
        columns={columns}
        data={actions}
        keyField="uniqueId"
        isLoading={isLoading || !botId}
        emptyMessage="No moderation actions found"
        emptyIcon={
          <div className="text-gray-300 dark:text-gray-600 mb-4 flex justify-center">
            <ClockIcon />
          </div>
        }
        sortable
        sortField={params.sortField}
        sortDirection={params.sortDirection}
        onSort={handleSort}
        filters={currentFilters}
        onFilterChange={handleFilterChange}
        showFilters
      />

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between pt-2">
          <p className="text-[13px] text-gray-500 dark:text-gray-400">
            Page {params.page} of {totalPages}
          </p>
          <div className="flex gap-2">
            <button
              onClick={() => handlePageChange(params.page - 1)}
              disabled={params.page <= 1}
              className="px-3 py-1.5 text-[13px] font-medium rounded-lg border border-gray-200 dark:border-gray-700 disabled:opacity-50 disabled:cursor-not-allowed hover:bg-gray-50 dark:hover:bg-white/5"
            >
              Previous
            </button>
            <button
              onClick={() => handlePageChange(params.page + 1)}
              disabled={params.page >= totalPages}
              className="px-3 py-1.5 text-[13px] font-medium rounded-lg border border-gray-200 dark:border-gray-700 disabled:opacity-50 disabled:cursor-not-allowed hover:bg-gray-50 dark:hover:bg-white/5"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
