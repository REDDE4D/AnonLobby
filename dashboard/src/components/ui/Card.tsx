// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import React from 'react';

type CardVariant = 'default' | 'glass' | 'flat';
type CardAccent = 'overview' | 'users' | 'analytics' | 'content' | 'admin' | 'security' | 'network';

interface CardProps {
 variant?: CardVariant;
 padding?: 'none' | 'sm' | 'md' | 'lg';
 accent?: CardAccent;
 className?: string;
 children: React.ReactNode;
 onClick?: () => void;
}

const variantClasses: Record<CardVariant, string> = {
 default:
 'glass-panel hover:shadow-[0_8px_24px_rgba(0,0,0,0.2)] transition-all duration-300',
 glass:
 'glass-panel-strong hover:shadow-[0_8px_24px_rgba(0,0,0,0.2)] transition-all duration-300',
 flat:
 'bg-transparent',
};

const paddingClasses = {
 none: '',
 sm: 'p-3 md:p-4',
 md: 'p-4 md:p-6',
 lg: 'p-6 md:p-8',
};

function Card({
 variant = 'default',
 padding = 'md',
 accent,
 className = '',
 children,
 onClick,
}: CardProps) {
 return (
 <div
 className={`rounded-xl ${variantClasses[variant]} ${paddingClasses[padding]} ${
 onClick ? 'cursor-pointer hover:shadow-[0_8px_24px_rgba(0,0,0,0.2)] transition-shadow duration-[var(--transition-normal)] card-hover' : ''
 } ${className}`}
 style={accent ? { borderTopWidth: '3px', borderTopStyle: 'solid', borderTopColor: `var(--color-section-${accent})` } : undefined}
 onClick={onClick}
 >
 {children}
 </div>
 );
}

export default React.memo(Card);
