// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import React from 'react';

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'success' | 'warning' | 'info' | 'purple';
type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
 variant?: ButtonVariant;
 size?: ButtonSize;
 isLoading?: boolean;
 icon?: React.ReactNode;
}

const variantClasses: Record<ButtonVariant, string> = {
 primary:
 'bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-[0_0_16px_rgba(99,102,241,0.3)] hover:shadow-[0_0_20px_rgba(99,102,241,0.4)] active:scale-[0.97]',
 secondary:
 'bg-white/[0.06] border border-white/[0.1] text-slate-200 hover:bg-white/[0.1] active:scale-[0.98]',
 danger:
 'bg-red-500/12 border border-red-500/25 text-red-400 hover:bg-red-500/20 active:scale-[0.97]',
 ghost:
 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-200',
 success:
 'bg-emerald-500/12 border border-emerald-500/25 text-emerald-400 hover:bg-emerald-500/20 active:scale-[0.97]',
 warning:
 'bg-orange-500/12 border border-orange-500/25 text-orange-400 hover:bg-orange-500/20 active:scale-[0.97]',
 info:
 'bg-cyan-500/12 border border-cyan-500/25 text-cyan-400 hover:bg-cyan-500/20 active:scale-[0.97]',
 purple:
 'bg-violet-500/12 border border-violet-500/25 text-violet-400 hover:bg-violet-500/20 active:scale-[0.97]',
};

const sizeClasses: Record<ButtonSize, string> = {
 sm: 'px-3 py-1.5 text-[13px] rounded-lg gap-1.5',
 md: 'px-4 py-2 text-[14px] rounded-lg gap-2',
 lg: 'px-6 py-3 text-[15px] rounded-lg gap-2.5',
};

function Button({
 variant = 'primary',
 size = 'md',
 isLoading = false,
 icon,
 children,
 className = '',
 disabled,
 ...props
}: ButtonProps) {
 return (
 <button
 className={`inline-flex items-center justify-center font-medium transition-all duration-[var(--transition-fast)] focus-ring disabled:opacity-50 disabled:cursor-not-allowed ${variantClasses[variant]} ${sizeClasses[size]} ${className}`}
 disabled={disabled || isLoading}
 {...props}
 >
 {isLoading ? (
 <div className="spinner" style={{ width: 16, height: 16, borderWidth: 2 }} />
 ) : icon ? (
 <span className="shrink-0">{icon}</span>
 ) : null}
 {children}
 </button>
 );
}

export default React.memo(Button);
