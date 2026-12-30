// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import React from 'react';

interface ModalField {
 name: string;
 label: string;
 type: string;
 required?: boolean;
 options?: { value: string; label: string }[];
}

interface ActionModalProps {
 title: string;
 onClose: () => void;
 onConfirm: (data: Record<string, any>) => void;
 confirmText: string;
 confirmClass: string;
 fields: ModalField[];
}

export default function ActionModal({
 title,
 onClose,
 onConfirm,
 confirmText,
 confirmClass,
 fields,
}: ActionModalProps) {
 const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
 e.preventDefault();
 const formData = new FormData(e.currentTarget);
 const data: Record<string, any> = {};
 fields.forEach((field) => {
 const value = formData.get(field.name);
 if (field.type === 'number') {
 data[field.name] = value ? Number(value) : undefined;
 } else {
 data[field.name] = value || undefined;
 }
 });
 onConfirm(data);
 };

 return (
 <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50">
 <div className="glass-panel-strong rounded-2xl shadow-2xl max-w-md w-full mx-4 p-5">
 <h3 className="text-[17px] font-semibold mb-5 text-white">{title}</h3>
 <form onSubmit={handleSubmit} className="space-y-4">
 {fields.map((field) => (
 <div key={field.name}>
 <label className="block text-[12px] font-medium text-slate-400 mb-1.5">
 {field.label}
 </label>
 {field.type === 'select' && field.options ? (
 <select
 name={field.name}
 required={field.required}
 className="w-full px-3 py-2.5 border border-white/[0.08] rounded-lg bg-white/[0.04] text-[14px] text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40 focus:border-indigo-500/30"
 >
 {field.options.map((opt) => (
 <option key={opt.value} value={opt.value}>
 {opt.label}
 </option>
 ))}
 </select>
 ) : (
 <input
 type={field.type}
 name={field.name}
 required={field.required}
 className="w-full px-3 py-2.5 border border-white/[0.08] rounded-lg bg-white/[0.04] text-[14px] text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 focus:border-indigo-500/30"
 />
 )}
 </div>
 ))}
 <div className="flex gap-3 justify-end pt-2">
 <button
 type="button"
 onClick={onClose}
 className="px-4 py-2 text-[13px] font-medium text-slate-400 bg-white/[0.04] border border-white/[0.08] rounded-lg hover:bg-white/[0.08] hover:text-slate-200 transition-all"
 >
 Cancel
 </button>
 <button
 type="submit"
 className={`px-4 py-2 text-[13px] font-medium text-white rounded-lg transition-all ${confirmClass}`}
 >
 {confirmText}
 </button>
 </div>
 </form>
 </div>
 </div>
 );
}
