// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import React, { useState, useRef } from 'react';

interface TooltipProps {
 content: string;
 position?: 'top' | 'bottom' | 'left' | 'right';
 children: React.ReactNode;
}

const positionClasses = {
 top: 'bottom-full left-1/2 -translate-x-1/2 mb-2',
 bottom: 'top-full left-1/2 -translate-x-1/2 mt-2',
 left: 'right-full top-1/2 -translate-y-1/2 mr-2',
 right: 'left-full top-1/2 -translate-y-1/2 ml-2',
};

function Tooltip({ content, position = 'top', children }: TooltipProps) {
 const [visible, setVisible] = useState(false);
 const timeoutRef = useRef<ReturnType<typeof setTimeout>>(undefined);

 const show = () => {
 clearTimeout(timeoutRef.current);
 timeoutRef.current = setTimeout(() => setVisible(true), 300);
 };

 const hide = () => {
 clearTimeout(timeoutRef.current);
 setVisible(false);
 };

 return (
 <div className="relative inline-flex" onMouseEnter={show} onMouseLeave={hide}>
 {children}
 {visible && (
 <div
 className={`absolute z-50 whitespace-nowrap pointer-events-none animate-fade-in glass-panel-strong rounded-lg text-xs text-slate-200 px-2.5 py-1.5 ${positionClasses[position]}`}
 >
 {content}
 </div>
 )}
 </div>
 );
}

export default React.memo(Tooltip);
