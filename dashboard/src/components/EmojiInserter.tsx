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
        className="px-2.5 py-1 text-[12px] text-gray-500 dark:text-gray-400 bg-gray-100 dark:bg-white/[0.06] rounded-lg hover:bg-gray-200 dark:hover:bg-white/[0.1] transition-colors"
      >
        😀 Emoji
      </button>

      {isOpen && (
        <div className="absolute z-50 top-full left-0 mt-2 w-[340px] bg-white dark:bg-[#2c2c2e] border border-black/[0.08] dark:border-white/[0.12] rounded-xl shadow-xl">
          {/* Category tabs */}
          <div className="flex gap-1 p-2 border-b border-black/[0.04] dark:border-white/[0.08] overflow-x-auto scrollbar-none">
            {EMOJI_CATEGORIES.map((cat, idx) => (
              <button
                key={cat.label}
                type="button"
                onClick={() => setActiveCategory(idx)}
                className={`px-2 py-1 text-[11px] font-medium rounded-md whitespace-nowrap transition-colors ${
                  activeCategory === idx
                    ? 'bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-400'
                    : 'text-gray-500 dark:text-gray-400 hover:bg-black/5 dark:hover:bg-white/10'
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
                  className="w-9 h-9 flex items-center justify-center text-[20px] rounded-lg hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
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
