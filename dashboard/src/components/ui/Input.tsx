// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import React, { forwardRef } from 'react';

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
 label?: string;
 error?: string;
 helperText?: string;
 icon?: React.ReactNode;
}

const Input = forwardRef<HTMLInputElement, InputProps>(
 ({ label, error, helperText, icon, className = '', ...props }, ref) => {
 return (
 <div className="space-y-1.5">
 {label && (
 <label className="block text-[11px] font-medium text-slate-400 uppercase tracking-wide">
 {label}
 </label>
 )}
 <div className="relative">
 {icon && (
 <div className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500">
 {icon}
 </div>
 )}
 <input
 ref={ref}
 className={`w-full px-3 py-2 text-[13px] bg-white/[0.04] border rounded-lg text-white placeholder:text-slate-500 transition-colors duration-[var(--transition-fast)] focus:outline-none focus:ring-1 focus:ring-indigo-500/20 focus:border-indigo-500/40 ${
 icon ? 'pl-10' : ''
 } ${
 error
 ? 'border-red-500/40 focus:ring-red-500/20 focus:border-red-500/40'
 : 'border-white/[0.1]'
 } ${className}`}
 {...props}
 />
 </div>
 {error && (
 <p className="text-[12px] text-red-400">{error}</p>
 )}
 {helperText && !error && (
 <p className="text-[12px] text-slate-500">{helperText}</p>
 )}
 </div>
 );
 }
);

Input.displayName = 'Input';

export default React.memo(Input);
