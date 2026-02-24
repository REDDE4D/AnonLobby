import { useState, useRef } from 'react';

interface JsonArrayEditorProps {
  value: any[];
  onChange: (value: any[]) => void;
  placeholder?: string;
  type?: 'string' | 'number';
}

export default function JsonArrayEditor({
  value,
  onChange,
  placeholder = 'Add item...',
  type = 'string',
}: JsonArrayEditorProps) {
  const [inputValue, setInputValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const items = Array.isArray(value) ? value : [];

  const addItem = () => {
    const trimmed = inputValue.trim();
    if (!trimmed) return;

    const newItem = type === 'number' ? Number(trimmed) : trimmed;
    if (type === 'number' && isNaN(newItem as number)) return;
    if (items.includes(newItem)) return;

    onChange([...items, newItem]);
    setInputValue('');
    inputRef.current?.focus();
  };

  const removeItem = (index: number) => {
    onChange(items.filter((_, i) => i !== index));
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addItem();
    } else if (e.key === 'Backspace' && inputValue === '' && items.length > 0) {
      removeItem(items.length - 1);
    }
  };

  return (
    <div className="space-y-2">
      {/* Tags display */}
      {items.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {items.map((item, index) => (
            <span
              key={index}
              className="inline-flex items-center gap-1 px-2.5 py-1 bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 text-[13px] font-medium rounded-lg"
            >
              {String(item)}
              <button
                onClick={() => removeItem(index)}
                className="ml-0.5 text-blue-400 dark:text-blue-400 hover:text-blue-600 dark:hover:text-blue-200 transition-colors"
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </span>
          ))}
        </div>
      )}

      {/* Input */}
      <div className="flex gap-2">
        <input
          ref={inputRef}
          type={type === 'number' ? 'number' : 'text'}
          value={inputValue}
          onChange={(e) => setInputValue(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className="flex-1 px-3 py-2 text-[14px] bg-gray-100 dark:bg-white/5 border-0 rounded-xl text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:ring-2 focus:ring-blue-500 outline-none"
        />
        <button
          onClick={addItem}
          disabled={!inputValue.trim()}
          className="px-3 py-2 text-[13px] font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/10 rounded-xl transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Add
        </button>
      </div>
      <p className="text-[12px] text-gray-400 dark:text-gray-500">
        Press Enter to add, Backspace to remove last
      </p>
    </div>
  );
}
