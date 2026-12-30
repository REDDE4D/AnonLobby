// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState, useRef, useEffect } from 'react';

export interface DateRange {
 start: Date;
 end: Date;
 label: string;
}

interface DateRangePickerProps {
 value: DateRange;
 onChange: (range: DateRange) => void;
 presets?: { label: string; days: number }[];
}

const DEFAULT_PRESETS = [
 { label: 'Today', days: 1 },
 { label: 'Last 7 days', days: 7 },
 { label: 'Last 30 days', days: 30 },
 { label: 'Last 90 days', days: 90 },
];

function formatDateInput(date: Date): string {
 return date.toISOString().split('T')[0];
}

function formatDateDisplay(date: Date): string {
 return date.toLocaleDateString(undefined, {
 month: 'short',
 day: 'numeric',
 year: date.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
 });
}

export function createDateRange(days: number, label?: string): DateRange {
 const end = new Date();
 end.setHours(23, 59, 59, 999);
 const start = new Date();
 start.setDate(start.getDate() - days + 1);
 start.setHours(0, 0, 0, 0);

 return {
 start,
 end,
 label: label || `Last ${days} days`,
 };
}

export function DateRangePicker({
 value,
 onChange,
 presets = DEFAULT_PRESETS,
}: DateRangePickerProps) {
 const [isOpen, setIsOpen] = useState(false);
 const [showCustom, setShowCustom] = useState(false);
 const [customStart, setCustomStart] = useState(formatDateInput(value.start));
 const [customEnd, setCustomEnd] = useState(formatDateInput(value.end));
 const dropdownRef = useRef<HTMLDivElement>(null);

 useEffect(() => {
 function handleClickOutside(event: MouseEvent) {
 if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
 setIsOpen(false);
 }
 }

 document.addEventListener('mousedown', handleClickOutside);
 return () => document.removeEventListener('mousedown', handleClickOutside);
 }, []);

 const handlePresetClick = (preset: { label: string; days: number }) => {
 const range = createDateRange(preset.days, preset.label);
 onChange(range);
 setShowCustom(false);
 setIsOpen(false);
 };

 const handleCustomApply = () => {
 const start = new Date(customStart);
 start.setHours(0, 0, 0, 0);
 const end = new Date(customEnd);
 end.setHours(23, 59, 59, 999);

 if (start > end) {
 return; // Invalid range
 }

 onChange({
 start,
 end,
 label: `${formatDateDisplay(start)} - ${formatDateDisplay(end)}`,
 });
 setIsOpen(false);
 };

 return (
 <div className="relative" ref={dropdownRef}>
 <button
 onClick={() => setIsOpen(!isOpen)}
 className="flex items-center gap-2 px-3 py-2 bg-white/[0.04] border border-white/[0.06] rounded-lg text-sm text-[var(--color-text-primary)] hover:bg-[var(--color-surface-secondary)] transition-colors"
 >
 <svg
 className="w-4 h-4 text-[var(--color-text-tertiary)]"
 fill="none"
 viewBox="0 0 24 24"
 stroke="currentColor"
 >
 <path
 strokeLinecap="round"
 strokeLinejoin="round"
 strokeWidth={2}
 d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"
 />
 </svg>
 <span>{value.label}</span>
 <svg
 className={`w-4 h-4 transition-transform ${isOpen ? 'rotate-180' : ''}`}
 fill="none"
 viewBox="0 0 24 24"
 stroke="currentColor"
 >
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
 </svg>
 </button>

 {isOpen && (
 <div className="absolute right-0 mt-2 w-full sm:w-64 max-w-[calc(100vw-2rem)] bg-white/[0.04] border border-white/[0.06] rounded-lg shadow-[var(--shadow-lg)] z-50">
 <div className="p-2">
 {/* Presets */}
 <div className="space-y-1">
 {presets.map((preset) => (
 <button
 key={preset.label}
 onClick={() => handlePresetClick(preset)}
 className={`w-full px-3 py-2 text-left text-sm rounded-md transition-colors ${
 value.label === preset.label
 ? 'bg-blue-50 bg-blue-500/10 text-blue-400'
 : 'text-[var(--color-text-primary)] hover:bg-[var(--color-surface-secondary)]'
 }`}
 >
 {preset.label}
 </button>
 ))}
 <button
 onClick={() => setShowCustom(!showCustom)}
 className={`w-full px-3 py-2 text-left text-sm rounded-md transition-colors ${
 showCustom
 ? 'bg-blue-50 bg-blue-500/10 text-blue-400'
 : 'text-[var(--color-text-primary)] hover:bg-[var(--color-surface-secondary)]'
 }`}
 >
 Custom range
 </button>
 </div>

 {/* Custom range picker */}
 {showCustom && (
 <div className="mt-3 pt-3 border-t border-[var(--color-border-default)]">
 <div className="space-y-3">
 <div>
 <label className="block text-xs text-[var(--color-text-secondary)] mb-1">
 Start date
 </label>
 <input
 type="date"
 value={customStart}
 onChange={(e) => setCustomStart(e.target.value)}
 max={customEnd}
 className="w-full px-2 py-1 text-sm border border-white/[0.06] rounded bg-[var(--color-surface-primary)] text-[var(--color-text-primary)]"
 />
 </div>
 <div>
 <label className="block text-xs text-[var(--color-text-secondary)] mb-1">
 End date
 </label>
 <input
 type="date"
 value={customEnd}
 onChange={(e) => setCustomEnd(e.target.value)}
 min={customStart}
 max={formatDateInput(new Date())}
 className="w-full px-2 py-1 text-sm border border-white/[0.06] rounded bg-[var(--color-surface-primary)] text-[var(--color-text-primary)]"
 />
 </div>
 <button
 onClick={handleCustomApply}
 className="w-full px-3 py-2 bg-blue-600 text-white text-sm rounded-md hover:bg-blue-700 transition-colors"
 >
 Apply
 </button>
 </div>
 </div>
 )}
 </div>
 </div>
 )}
 </div>
 );
}

export default DateRangePicker;
