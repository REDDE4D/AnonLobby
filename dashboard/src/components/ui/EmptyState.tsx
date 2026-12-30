// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import React from 'react';

interface EmptyStateProps {
 icon?: React.ReactNode;
 title: string;
 description?: string;
 action?: React.ReactNode;
}

function EmptyState({ icon, title, description, action }: EmptyStateProps) {
 return (
 <div className="flex flex-col items-center justify-center py-12 px-6 text-center">
 {icon ? (
 <div className="mb-4">{icon}</div>
 ) : (
 <div className="w-16 h-16 mb-4 rounded-full bg-white/[0.05] flex items-center justify-center">
 <svg
 className="w-8 h-8 text-slate-500"
 fill="none"
 viewBox="0 0 24 24"
 stroke="currentColor"
 strokeWidth={1.5}
 >
 <path
 strokeLinecap="round"
 strokeLinejoin="round"
 d="M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5m6 4.125l2.25 2.25m0 0l2.25 2.25M12 13.875l2.25-2.25M12 13.875l-2.25 2.25M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z"
 />
 </svg>
 </div>
 )}
 <h3 className="text-[15px] font-medium text-white">{title}</h3>
 {description && (
 <p className="mt-1 text-[13px] text-slate-400 max-w-sm">
 {description}
 </p>
 )}
 {action && <div className="mt-4">{action}</div>}
 </div>
 );
}

export default React.memo(EmptyState);
