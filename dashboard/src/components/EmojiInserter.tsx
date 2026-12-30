// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState, useRef, useEffect } from 'react';

interface EmojiInserterProps {
 textareaRef: React.RefObject<HTMLTextAreaElement | null>;
 onInsert: (emoji: string, cursorPosition: number) => void;
}

const EMOJI_CATEGORIES: { label: string; emojis: string[] }[] = [
 {
 label: 'Smileys',
 emojis: [
 '😀', '😃', '😄', '😁', '😆', '😅', '🤣', '😂', '🙂', '😊',
 '😇', '🥰', '😍', '🤩', '😘', '😋', '😛', '🤔', '🤫', '🤭',
 '😶', '😐', '🙄', '😏', '😣', '😥', '😮', '🤐', '😯', '😪',
 '🤤', '😴', '🥱', '😵', '🤯', '🤠', '🥳', '🥸', '😎', '🤓',
 '🧐', '😤', '😠', '🤬', '😈', '💀', '☠️', '🤡', '👹', '👻',
 ],
 },
 {
 label: 'Gestures',
 emojis: [
 '👋', '🤚', '🖐️', '✋', '🖖', '👌', '🤌', '🤏', '✌️', '🤞',
 '🤟', '🤘', '🤙', '👈', '👉', '👆', '👇', '☝️', '👍', '👎',
 '✊', '👊', '🤛', '🤜', '👏', '🙌', '🫶', '👐', '🤲', '🤝',
 '🙏', '💪', '🦾', '🫡', '🫰', '🤳', '💅',
 ],
 },
 {
 label: 'Celebrations',
 emojis: [
 '🎉', '🎊', '🎈', '🎁', '🎀', '🎗️', '🏆', '🥇', '🥈', '🥉',
 '🏅', '🎖️', '🎄', '🎃', '🎆', '🎇', '🧨', '✨', '🎵', '🎶',
 '🎤', '🎧', '🎼', '🎬', '🎮', '🎲', '🎯', '🎳', '🎪', '🎭',
 ],
 },
 {
 label: 'Hearts',
 emojis: [
 '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💔',
 '❤️‍🔥', '💖', '💗', '💓', '💞', '💕', '💝', '💘', '💯', '💢',
 '💥', '💫', '💦', '💨', '💤',
 ],
 },
 {
 label: 'Arrows & Signs',
 emojis: [
 '➡️', '⬅️', '⬆️', '⬇️', '↗️', '↘️', '↙️', '↖️', '↕️', '↔️',
 '🔄', '🔃', '🔙', '🔚', '🔛', '🔜', '🔝', '✅', '❌', '❓',
 '❗', '‼️', '⁉️', '⭕', '🔴', '🟠', '🟡', '🟢', '🔵', '🟣',
 '🟤', '⚫', '⚪', '🔶', '🔷', '🔸', '🔹',
 ],
 },
 {
 label: 'Objects',
 emojis: [
 '📢', '📣', '📯', '🔔', '🔕', '📌', '📍', '🔗', '🔒', '🔓',
 '📝', '📋', '📊', '📈', '📉', '📆', '📅', '🗓️', '📎', '🖇️',
 '✂️', '🔧', '🔨', '⚙️', '🛠️', '💡', '🔦', '📱', '💻', '🖥️',
 ],
 },
 {
 label: 'Nature',
 emojis: [
 '☀️', '🌤️', '⛅', '🌥️', '🌦️', '🌧️', '⛈️', '🌩️', '🌈', '⭐',
 '🌟', '🔥', '💧', '🌊', '🌸', '🌺', '🌻', '🌹', '🍀', '🌿',
 '🍃', '🌴', '🌵', '🌾', '🍁', '🍂', '🌙', '❄️', '☁️', '🌍',
 ],
 },
 {
 label: 'Animals',
 emojis: [
 '🐶', '🐱', '🐭', '🐹', '🐰', '🦊', '🐻', '🐼', '🐨', '🐯',
 '🦁', '🐮', '🐷', '🐸', '🐵', '🐔', '🐧', '🐦', '🦅', '🦆',
 '🦉', '🦇', '🐺', '🐝', '🦋', '🐍', '🐉', '🦄', '🐳', '🐬',
 '🦈', '🐙', '🦑', '🦀', '🐞', '🐾',
 ],
 },
];

export default function EmojiInserter({ textareaRef, onInsert }: EmojiInserterProps) {
 const [isOpen, setIsOpen] = useState(false);
 const [activeCategory, setActiveCategory] = useState(0);
 const containerRef = useRef<HTMLDivElement>(null);

 // Close on outside click
 useEffect(() => {
 if (!isOpen) return;
 const handleClick = (e: MouseEvent) => {
 if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
 setIsOpen(false);
 }
 };
 document.addEventListener('mousedown', handleClick);
 return () => document.removeEventListener('mousedown', handleClick);
 }, [isOpen]);

 // Close on Escape
 useEffect(() => {
 if (!isOpen) return;
 const handleKey = (e: KeyboardEvent) => {
 if (e.key === 'Escape') setIsOpen(false);
 };
 document.addEventListener('keydown', handleKey);
 return () => document.removeEventListener('keydown', handleKey);
 }, [isOpen]);

 const handleEmojiClick = (emoji: string) => {
 const textarea = textareaRef.current;
 const cursorPos = textarea?.selectionStart ?? 0;
 onInsert(emoji, cursorPos);
 };

 return (
 <div ref={containerRef} className="relative">
 <button
 type="button"
 onClick={() => setIsOpen(!isOpen)}
 className="px-2.5 py-1 text-[12px] text-[var(--color-text-secondary)] bg-[var(--color-surface-tertiary)] rounded-lg hover:bg-[var(--color-surface-tertiary)] transition-colors"
 >
 😀 Emoji
 </button>

 {isOpen && (
 <div className="absolute z-50 top-full left-0 mt-2 w-[340px] bg-[var(--color-surface-tertiary)] border border-white/[0.08] rounded-xl shadow-[var(--shadow-xl)]">
 {/* Category tabs */}
 <div className="flex gap-1 p-2 border-b border-[var(--color-border-default)] overflow-x-auto scrollbar-none">
 {EMOJI_CATEGORIES.map((cat, idx) => (
 <button
 key={cat.label}
 type="button"
 onClick={() => setActiveCategory(idx)}
 className={`px-2 py-1 text-[11px] font-medium rounded-md whitespace-nowrap transition-colors ${
 activeCategory === idx
 ? 'bg-blue-500/15 text-blue-400'
 : 'text-[var(--color-text-secondary)] hover:bg-black/5'
 }`}
 >
 {cat.label}
 </button>
 ))}
 </div>

 {/* Emoji grid */}
 <div className="max-h-[240px] overflow-y-auto p-2">
 <div className="grid grid-cols-8 gap-0.5">
 {EMOJI_CATEGORIES[activeCategory].emojis.map((emoji) => (
 <button
 key={emoji}
 type="button"
 onClick={() => handleEmojiClick(emoji)}
 className="w-9 h-9 flex items-center justify-center text-[20px] rounded-lg hover:bg-black/5 transition-colors"
 >
 {emoji}
 </button>
 ))}
 </div>
 </div>
 </div>
 )}
 </div>
 );
}
