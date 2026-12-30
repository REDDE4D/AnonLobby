// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import React from 'react';

interface PageHeaderProps {
 title: string;
 description?: string;
 actions?: React.ReactNode;
 badge?: React.ReactNode;
 accentColor?: string; // CSS color value or var(--color-section-*)
}

function PageHeader({ title, description, actions, badge, accentColor }: PageHeaderProps) {
 return (
 <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
 <div>
 <div className="flex items-center gap-3">
 {accentColor && (
 <span
 className="shrink-0 rounded-full"
 style={{ width: 6, height: 6, backgroundColor: accentColor }}
 />
 )}
 <h1 className="text-[24px] md:text-[28px] font-bold text-white tracking-tight">
 {title}
 </h1>
 {badge}
 </div>
 {description && (
 <p className="mt-1 text-[14px] text-slate-500">
 {description}
 </p>
 )}
 </div>
 {actions && <div className="flex items-center gap-3 shrink-0">{actions}</div>}
 </div>
 );
}

export default React.memo(PageHeader);
