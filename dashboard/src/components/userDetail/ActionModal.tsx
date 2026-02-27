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
    <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50">
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-2xl max-w-md w-full mx-4 p-4 md:p-6">
        <h3 className="text-[20px] font-semibold mb-5 text-gray-900 dark:text-white">{title}</h3>
        <form onSubmit={handleSubmit} className="space-y-5">
          {fields.map((field) => (
            <div key={field.name}>
              <label className="block text-[13px] text-gray-500 dark:text-gray-400 mb-2">
                {field.label}
              </label>
              {field.type === 'select' && field.options ? (
                <select
                  name={field.name}
                  required={field.required}
                  className="w-full px-4 py-2.5 border border-black/[0.08] dark:border-white/[0.12] rounded-xl bg-white dark:bg-[#2c2c2e] text-[15px] text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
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
                  className="w-full px-4 py-2.5 border border-black/[0.08] dark:border-white/[0.12] rounded-xl bg-white dark:bg-[#2c2c2e] text-[15px] text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              )}
            </div>
          ))}
          <div className="flex gap-3 justify-end pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2.5 text-[15px] font-medium text-gray-600 dark:text-gray-300 hover:bg-black/5 dark:hover:bg-white/10 rounded-xl transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              className={`px-5 py-2.5 text-[15px] font-medium text-white rounded-xl transition-colors ${confirmClass}`}
            >
              {confirmText}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
