import { useState } from 'react';
import type { Setting } from '../../types';
import { SETTING_META } from '../../utils/settingsMeta';
import JsonArrayEditor from './JsonArrayEditor';

interface SettingEditorProps {
  setting: Setting;
  onSave: (key: string, value: any) => void;
  isSaving: boolean;
}

export default function SettingEditor({ setting, onSave, isSaving }: SettingEditorProps) {
  const meta = SETTING_META[setting.key];
  const editorHint = meta?.editorHint;

  // Boolean toggle - no edit mode needed
  if (setting.type === 'boolean') {
    return (
      <div className="flex items-center gap-3">
        <button
          onClick={() => onSave(setting.key, !setting.value)}
          disabled={isSaving}
          className={`relative w-[51px] h-[31px] rounded-full transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 dark:focus:ring-offset-[#1c1c1e] disabled:opacity-50 ${
            setting.value
              ? 'bg-green-500'
              : 'bg-gray-200 dark:bg-white/[0.16]'
          }`}
        >
          <span
            className={`absolute top-[2px] left-[2px] w-[27px] h-[27px] bg-white rounded-full shadow-sm transition-transform duration-200 ease-in-out ${
              setting.value ? 'translate-x-[20px]' : 'translate-x-0'
            }`}
          />
        </button>
        <span className="text-[13px] text-gray-500 dark:text-gray-400 min-w-[56px]">
          {setting.value ? 'Enabled' : 'Disabled'}
        </span>
      </div>
    );
  }

  // Readonly display
  if (editorHint === 'readonly') {
    return <ReadonlyDisplay setting={setting} />;
  }

  // All other types use inline editing
  return (
    <InlineEditor
      setting={setting}
      editorHint={editorHint}
      onSave={onSave}
      isSaving={isSaving}
    />
  );
}

function ReadonlyDisplay({ setting }: { setting: Setting }) {
  const displayValue = setting.type === 'json'
    ? JSON.stringify(setting.value, null, 2)
    : String(setting.value ?? '—');

  return (
    <div className="px-3 py-2 bg-gray-50 dark:bg-white/[0.04] text-[14px] text-gray-500 dark:text-gray-400 rounded-xl font-mono max-w-xs truncate" title={displayValue}>
      {displayValue}
    </div>
  );
}

interface InlineEditorProps {
  setting: Setting;
  editorHint?: string;
  onSave: (key: string, value: any) => void;
  isSaving: boolean;
}

function InlineEditor({ setting, editorHint, onSave, isSaving }: InlineEditorProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState<any>(null);

  const startEdit = () => {
    if (setting.type === 'json') {
      setEditValue(setting.value);
    } else {
      setEditValue(String(setting.value ?? ''));
    }
    setIsEditing(true);
  };

  const cancelEdit = () => {
    setIsEditing(false);
    setEditValue(null);
  };

  const handleSave = () => {
    let value: any = editValue;

    if (setting.type === 'number') {
      value = parseFloat(editValue);
      if (isNaN(value)) return;
      if (setting.minValue != null && value < setting.minValue) return;
      if (setting.maxValue != null && value > setting.maxValue) return;
    } else if (setting.type === 'json') {
      // Already parsed for tags/id-list editors
      value = editValue;
    }

    onSave(setting.key, value);
    setIsEditing(false);
    setEditValue(null);
  };

  if (!isEditing) {
    return <ValueDisplay setting={setting} editorHint={editorHint} onEdit={startEdit} />;
  }

  return (
    <div className="space-y-3">
      <EditorWidget
        setting={setting}
        editorHint={editorHint}
        value={editValue}
        onChange={setEditValue}
      />
      <div className="flex items-center gap-2">
        <button
          onClick={handleSave}
          disabled={isSaving}
          className="px-4 py-1.5 text-[13px] font-medium bg-blue-500 text-white rounded-lg hover:bg-blue-600 active:scale-[0.98] transition-all disabled:opacity-50"
        >
          {isSaving ? 'Saving...' : 'Save'}
        </button>
        <button
          onClick={cancelEdit}
          className="px-4 py-1.5 text-[13px] font-medium text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-white/[0.05] rounded-lg transition-colors"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function ValueDisplay({
  setting,
  editorHint,
  onEdit,
}: {
  setting: Setting;
  editorHint?: string;
  onEdit: () => void;
}) {
  const meta = SETTING_META[setting.key];

  // Masked display for sensitive values
  if (editorHint === 'masked') {
    return (
      <div className="flex items-center gap-2">
        <span className="px-3 py-1.5 bg-gray-100 dark:bg-white/[0.08] text-[14px] text-gray-500 dark:text-gray-400 rounded-lg font-mono tracking-wider">
          {'•'.repeat(12)}
        </span>
        <button
          onClick={onEdit}
          className="px-3 py-1.5 text-[13px] text-blue-500 font-medium hover:bg-blue-50 dark:hover:bg-blue-500/10 rounded-lg transition-colors"
        >
          Edit
        </button>
      </div>
    );
  }

  // Dropdown display
  if (editorHint === 'dropdown' && meta?.dropdownOptions) {
    const selected = meta.dropdownOptions.find((o) => o.value === String(setting.value));
    return (
      <div className="flex items-center gap-2">
        <span className="px-3 py-1.5 bg-gray-100 dark:bg-white/[0.08] text-[14px] text-gray-700 dark:text-gray-300 rounded-lg">
          {selected?.label || String(setting.value)}
        </span>
        <button
          onClick={onEdit}
          className="px-3 py-1.5 text-[13px] text-blue-500 font-medium hover:bg-blue-50 dark:hover:bg-blue-500/10 rounded-lg transition-colors"
        >
          Edit
        </button>
      </div>
    );
  }

  // Tags display for JSON arrays
  if ((editorHint === 'tags' || editorHint === 'id-list') && Array.isArray(setting.value)) {
    return (
      <div className="flex items-center gap-2">
        <div className="flex flex-wrap gap-1">
          {setting.value.length === 0 ? (
            <span className="text-[13px] text-gray-400 dark:text-gray-500 italic">Empty</span>
          ) : (
            setting.value.slice(0, 5).map((item: any, i: number) => (
              <span
                key={i}
                className="px-2 py-0.5 bg-gray-100 dark:bg-white/[0.08] text-[13px] text-gray-700 dark:text-gray-300 rounded-md"
              >
                {String(item)}
              </span>
            ))
          )}
          {setting.value.length > 5 && (
            <span className="text-[13px] text-gray-400 dark:text-gray-500">
              +{setting.value.length - 5} more
            </span>
          )}
        </div>
        <button
          onClick={onEdit}
          className="px-3 py-1.5 text-[13px] text-blue-500 font-medium hover:bg-blue-50 dark:hover:bg-blue-500/10 rounded-lg transition-colors shrink-0"
        >
          Edit
        </button>
      </div>
    );
  }

  // Datetime display
  if (editorHint === 'datetime') {
    const displayVal = setting.value
      ? new Date(setting.value).toLocaleString()
      : '—';
    return (
      <div className="flex items-center gap-2">
        <span className="px-3 py-1.5 bg-gray-100 dark:bg-white/[0.08] text-[14px] text-gray-700 dark:text-gray-300 rounded-lg">
          {displayVal}
        </span>
        <button
          onClick={onEdit}
          className="px-3 py-1.5 text-[13px] text-blue-500 font-medium hover:bg-blue-50 dark:hover:bg-blue-500/10 rounded-lg transition-colors"
        >
          Edit
        </button>
      </div>
    );
  }

  // JSON display (non-array)
  if (setting.type === 'json' && !Array.isArray(setting.value)) {
    return (
      <div className="flex items-center gap-2">
        <span className="px-3 py-1.5 bg-gray-100 dark:bg-white/[0.08] text-[14px] text-gray-500 dark:text-gray-400 rounded-lg font-mono">
          JSON
        </span>
        <button
          onClick={onEdit}
          className="px-3 py-1.5 text-[13px] text-blue-500 font-medium hover:bg-blue-50 dark:hover:bg-blue-500/10 rounded-lg transition-colors"
        >
          Edit
        </button>
      </div>
    );
  }

  // Number display with range
  if (setting.type === 'number') {
    return (
      <div className="flex items-center gap-2">
        <span className="px-3 py-1.5 bg-gray-100 dark:bg-white/[0.08] text-[14px] text-gray-700 dark:text-gray-300 rounded-lg tabular-nums font-medium">
          {String(setting.value)}
        </span>
        <button
          onClick={onEdit}
          className="px-3 py-1.5 text-[13px] text-blue-500 font-medium hover:bg-blue-50 dark:hover:bg-blue-500/10 rounded-lg transition-colors"
        >
          Edit
        </button>
      </div>
    );
  }

  // Default string display
  return (
    <div className="flex items-center gap-2">
      <span className="px-3 py-1.5 bg-gray-100 dark:bg-white/[0.08] text-[14px] text-gray-700 dark:text-gray-300 rounded-lg max-w-xs truncate">
        {String(setting.value ?? '')}
      </span>
      <button
        onClick={onEdit}
        className="px-3 py-1.5 text-[13px] text-blue-500 font-medium hover:bg-blue-50 dark:hover:bg-blue-500/10 rounded-lg transition-colors"
      >
        Edit
      </button>
    </div>
  );
}

function EditorWidget({
  setting,
  editorHint,
  value,
  onChange,
}: {
  setting: Setting;
  editorHint?: string;
  value: any;
  onChange: (value: any) => void;
}) {
  const meta = SETTING_META[setting.key];

  // Dropdown
  if (editorHint === 'dropdown' && meta?.dropdownOptions) {
    return (
      <select
        value={String(value)}
        onChange={(e) => onChange(e.target.value)}
        className="px-3 py-2 bg-gray-100 dark:bg-white/5 border-0 rounded-xl text-[14px] text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
      >
        {meta.dropdownOptions.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    );
  }

  // Tags editor (mute_durations, alias_banned_words)
  if (editorHint === 'tags') {
    return (
      <JsonArrayEditor
        value={Array.isArray(value) ? value : []}
        onChange={onChange}
        placeholder="Add value..."
        type="string"
      />
    );
  }

  // ID list editor (registration_allowed_ids)
  if (editorHint === 'id-list') {
    return (
      <JsonArrayEditor
        value={Array.isArray(value) ? value : []}
        onChange={onChange}
        placeholder="Add Telegram ID..."
        type="number"
      />
    );
  }

  // Datetime
  if (editorHint === 'datetime') {
    const isoValue = value ? new Date(value).toISOString().slice(0, 16) : '';
    return (
      <div className="flex items-center gap-2">
        <input
          type="datetime-local"
          value={isoValue}
          onChange={(e) => {
            onChange(e.target.value ? new Date(e.target.value).toISOString() : null);
          }}
          className="px-3 py-2 bg-gray-100 dark:bg-white/5 border-0 rounded-xl text-[14px] text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
        />
        {value && (
          <button
            onClick={() => onChange(null)}
            className="px-2 py-1.5 text-[12px] text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10 rounded-lg transition-colors"
          >
            Clear
          </button>
        )}
      </div>
    );
  }

  // Masked text
  if (editorHint === 'masked') {
    return (
      <input
        type="password"
        value={String(value)}
        onChange={(e) => onChange(e.target.value)}
        className="w-full max-w-sm px-3 py-2 bg-gray-100 dark:bg-white/5 border-0 rounded-xl text-[14px] text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none font-mono"
        autoComplete="off"
      />
    );
  }

  // JSON (non-array)
  if (setting.type === 'json' && !Array.isArray(value)) {
    const [jsonStr, setJsonStr] = useState(JSON.stringify(value, null, 2));
    const [jsonError, setJsonError] = useState<string | null>(null);

    return (
      <div className="space-y-1">
        <textarea
          value={jsonStr}
          onChange={(e) => {
            setJsonStr(e.target.value);
            try {
              const parsed = JSON.parse(e.target.value);
              onChange(parsed);
              setJsonError(null);
            } catch {
              setJsonError('Invalid JSON');
            }
          }}
          className="w-full max-w-lg h-32 px-3 py-2 bg-gray-100 dark:bg-white/5 border-0 rounded-xl font-mono text-[13px] text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none resize-y"
        />
        {jsonError && (
          <p className="text-[12px] text-red-500">{jsonError}</p>
        )}
      </div>
    );
  }

  // Number input
  if (setting.type === 'number') {
    return (
      <div className="space-y-1">
        <input
          type="number"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          min={setting.minValue ?? undefined}
          max={setting.maxValue ?? undefined}
          className="w-36 px-3 py-2 bg-gray-100 dark:bg-white/5 border-0 rounded-xl text-[14px] text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none tabular-nums"
        />
        {(setting.minValue != null || setting.maxValue != null) && (
          <p className="text-[12px] text-gray-400 dark:text-gray-500">
            Range: {setting.minValue ?? '—'} to {setting.maxValue ?? '—'}
          </p>
        )}
      </div>
    );
  }

  // Default string input
  return (
    <input
      type="text"
      value={String(value)}
      onChange={(e) => onChange(e.target.value)}
      className="w-full max-w-sm px-3 py-2 bg-gray-100 dark:bg-white/5 border-0 rounded-xl text-[14px] text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
    />
  );
}
