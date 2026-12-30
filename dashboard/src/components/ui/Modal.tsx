// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import React, { useEffect, useCallback } from 'react';

interface ModalProps {
 isOpen: boolean;
 onClose: () => void;
 title?: string;
 size?: 'sm' | 'md' | 'lg' | 'xl';
 children: React.ReactNode;
 footer?: React.ReactNode;
}

const sizeClasses = {
 sm: 'max-w-sm',
 md: 'max-w-lg',
 lg: 'max-w-2xl',
 xl: 'max-w-4xl',
};

function Modal({ isOpen, onClose, title, size = 'md', children, footer }: ModalProps) {
 const handleEscape = useCallback(
 (e: KeyboardEvent) => {
 if (e.key === 'Escape') onClose();
 },
 [onClose]
 );

 useEffect(() => {
 if (isOpen) {
 document.addEventListener('keydown', handleEscape);
 document.body.style.overflow = 'hidden';
 }
 return () => {
 document.removeEventListener('keydown', handleEscape);
 document.body.style.overflow = '';
 };
 }, [isOpen, handleEscape]);

 if (!isOpen) return null;

 return (
 <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
 {/* Backdrop */}
 <div
 className="absolute inset-0 bg-[rgba(8,7,26,0.9)] backdrop-blur-sm animate-fade-in"
 onClick={onClose}
 />

 {/* Content */}
 <div
 className={`relative w-full ${sizeClasses[size]} glass-panel-strong rounded-[14px] shadow-[0_24px_64px_rgba(0,0,0,0.5),0_0_0_1px_rgba(255,255,255,0.04)_inset] animate-scale-in max-h-[85vh] flex flex-col`}
 >
 {/* Header */}
 {title && (
 <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.06]">
 <h2 className="text-[17px] font-semibold text-white">
 {title}
 </h2>
 <button
 onClick={onClose}
 className="p-1.5 rounded-lg hover:bg-white/[0.08] transition-colors text-slate-500 hover:text-white"
 >
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
 </svg>
 </button>
 </div>
 )}

 {/* Body */}
 <div className="px-6 py-4 overflow-y-auto flex-1">{children}</div>

 {/* Footer */}
 {footer && (
 <div className="px-6 py-4 border-t border-white/[0.06] flex items-center justify-end gap-3">
 {footer}
 </div>
 )}
 </div>
 </div>
 );
}

export default React.memo(Modal);
