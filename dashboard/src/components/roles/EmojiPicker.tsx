import { useState, useRef, useEffect } from 'react';

interface EmojiPickerProps {
  value: string;
  onChange: (emoji: string) => void;
}

const EMOJI_CATEGORIES: { label: string; emojis: string[] }[] = [
  {
    label: 'Crowns & Stars',
    emojis: ['👑', '🌟', '⭐', '💫', '✨', '🔥', '💎', '🏆', '🥇', '🥈', '🥉', '🎖️', '🏅', '⚡'],
  },
  {
    label: 'Shields & Tools',
    emojis: ['🛡️', '⚔️', '🔒', '🔑', '🔧', '🔨', '⚙️', '🎯', '🗡️', '🏹', '💣', '🧲', '🪓', '🔱'],
  },
  {
    label: 'People & Roles',
    emojis: ['👤', '👥', '🧑‍💼', '🧑‍⚖️', '🧑‍🔧', '🦸', '🦹', '🤖', '👮', '🕵️', '💂', '🧙', '🥷', '👻'],
  },
  {
    label: 'Hearts & Symbols',
    emojis: ['❤️', '💙', '💚', '💛', '💜', '🖤', '🤍', '🧡', '💖', '💝', '♠️', '♣️', '♥️', '♦️'],
  },
  {
    label: 'Animals & Nature',
    emojis: ['🦅', '🐺', '🦁', '🐉', '🦊', '🐝', '🦈', '🐍', '🦇', '🦂', '🕷️', '🐋', '🦄', '🐾'],
  },
  {
    label: 'Objects & Misc',
    emojis: ['📌', '🎪', '🎭', '🎵', '🎮', '🎲', '🧿', '📿', '💰', '💸', '🌈', '☀️', '🌙', '❄️'],
  },
];

export default function EmojiPicker({ value, onChange }: EmojiPickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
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

  const filteredCategories = search
    ? EMOJI_CATEGORIES.map((cat) => ({
        ...cat,
        emojis: cat.emojis.filter((e) => e.includes(search)),
      })).filter((cat) => cat.emojis.length > 0)
    : EMOJI_CATEGORIES;

  return (
    <div ref={containerRef} className="relative">
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          className="flex items-center justify-center w-[42px] h-[42px] border border-black/[0.08] dark:border-white/[0.12] rounded-xl bg-white dark:bg-[#2c2c2e] text-[20px] hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
        >
          {value || '😀'}
        </button>
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Pick or paste emoji"
          className="flex-1 px-4 py-2.5 border border-black/[0.08] dark:border-white/[0.12] rounded-xl bg-white dark:bg-[#2c2c2e] text-[15px] text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
        />
        {value && (
          <button
            type="button"
            onClick={() => onChange('')}
            className="px-3 py-2.5 text-[13px] text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 border border-black/[0.08] dark:border-white/[0.12] rounded-xl hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
          >
            Clear
          </button>
        )}
      </div>

      {isOpen && (
        <div className="absolute z-50 top-full left-0 mt-2 w-[320px] bg-white dark:bg-[#2c2c2e] border border-black/[0.08] dark:border-white/[0.12] rounded-xl shadow-xl">
          {/* Search */}
          <div className="p-2 border-b border-black/[0.04] dark:border-white/[0.08]">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Paste emoji to filter..."
              autoFocus
              className="w-full px-3 py-1.5 border border-black/[0.08] dark:border-white/[0.12] rounded-lg bg-gray-50 dark:bg-[#1c1c1e] text-[13px] text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
          </div>

          {/* Emoji grid */}
          <div className="max-h-[280px] overflow-y-auto p-2 space-y-3">
            {filteredCategories.map((cat) => (
              <div key={cat.label}>
                <p className="text-[11px] font-medium text-gray-400 dark:text-gray-500 uppercase tracking-wider px-1 mb-1.5">
                  {cat.label}
                </p>
                <div className="grid grid-cols-7 gap-0.5">
                  {cat.emojis.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => {
                        onChange(emoji);
                        setIsOpen(false);
                        setSearch('');
                      }}
                      className={`w-9 h-9 flex items-center justify-center text-[20px] rounded-lg transition-colors ${
                        value === emoji
                          ? 'bg-blue-100 dark:bg-blue-500/20'
                          : 'hover:bg-black/5 dark:hover:bg-white/10'
                      }`}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            {filteredCategories.length === 0 && (
              <p className="text-[13px] text-gray-400 dark:text-gray-500 text-center py-4">
                No emojis match
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
