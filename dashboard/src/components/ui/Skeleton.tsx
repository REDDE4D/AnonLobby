// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import React from 'react';

interface SkeletonProps {
 width?: string | number;
 height?: string | number;
 rounded?: 'sm' | 'md' | 'lg' | 'full';
 className?: string;
}

const roundedClasses = {
 sm: 'rounded-lg',
 md: 'rounded-xl',
 lg: 'rounded-2xl',
 full: 'rounded-full',
};

function Skeleton({ width, height = 16, rounded = 'md', className = '' }: SkeletonProps) {
 return (
 <div
 className={`skeleton ${roundedClasses[rounded]} ${className}`}
 style={{
 width: typeof width === 'number' ? `${width}px` : width,
 height: typeof height === 'number' ? `${height}px` : height,
 background: 'linear-gradient(90deg, rgba(255,255,255,0.04) 25%, rgba(255,255,255,0.06) 50%, rgba(255,255,255,0.04) 75%)',
 backgroundSize: '200% 100%',
 animation: 'skeleton-shimmer 1.5s infinite',
 }}
 />
 );
}

export function SkeletonText({ lines = 3, className = '' }: { lines?: number; className?: string }) {
 return (
 <div className={`space-y-3 ${className}`}>
 {Array.from({ length: lines }).map((_, i) => (
 <Skeleton
 key={i}
 width={i === lines - 1 ? '60%' : '100%'}
 height={14}
 rounded="sm"
 />
 ))}
 </div>
 );
}

export function SkeletonCard({ className = '' }: { className?: string }) {
 return (
 <div
 className={`glass-panel rounded-xl p-6 ${className}`}
 >
 <Skeleton width={120} height={12} rounded="sm" className="mb-3" />
 <Skeleton width={80} height={28} rounded="sm" className="mb-2" />
 <Skeleton width="60%" height={12} rounded="sm" />
 </div>
 );
}

export default React.memo(Skeleton);
