// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import React, { forwardRef } from 'react';

interface SelectOption {
 value: string;
 label: string;
}

interface SelectProps extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'children'> {
 label?: string;
 error?: string;
 options: SelectOption[];
 placeholder?: string;
}

const Select = forwardRef<HTMLSelectElement, SelectProps>(
 ({ label, error, options, placeholder, className = '', ...props }, ref) => {
 return (
 <div className="space-y-1.5">
 {label && (
 <label className="block text-[11px] font-medium text-slate-400 uppercase tracking-wide">
 {label}
 </label>
 )}
 <select
 ref={ref}
 className={`w-full px-3 py-2 text-[13px] bg-white/[0.04] border rounded-lg text-white transition-colors duration-[var(--transition-fast)] focus:outline-none focus:ring-1 focus:ring-indigo-500/20 focus:border-indigo-500/40 appearance-none cursor-pointer ${
 error
 ? 'border-red-500/40'
 : 'border-white/[0.1]'
 } ${className}`}
 {...props}
 >
 {placeholder && <option value="">{placeholder}</option>}
 {options.map((opt) => (
 <option key={opt.value} value={opt.value}>
 {opt.label}
 </option>
 ))}
 </select>
 {error && (
 <p className="text-[12px] text-red-400">{error}</p>
 )}
 </div>
 );
 }
);

Select.displayName = 'Select';

export default React.memo(Select);
