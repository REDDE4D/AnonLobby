import { useState } from 'react';
import type { Voucher } from '../../api/voucherClient';

interface GenerateVoucherModalProps {
  onClose: () => void;
  onGenerate: (params: { count: number; expiresInDays?: number; notes?: string }) => Promise<Voucher[]>;
}

export default function GenerateVoucherModal({ onClose, onGenerate }: GenerateVoucherModalProps) {
  const [count, setCount] = useState(1);
  const [expiresInDays, setExpiresInDays] = useState<string>('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [generatedVouchers, setGeneratedVouchers] = useState<Voucher[] | null>(null);
  const [copied, setCopied] = useState(false);

  const handleGenerate = async () => {
    setError('');
    setLoading(true);
    try {
      const params: any = { count };
      if (expiresInDays) {
        const days = parseInt(expiresInDays);
        if (isNaN(days) || days < 1 || days > 365) {
          setError('Expiry must be between 1 and 365 days');
          setLoading(false);
          return;
        }
        params.expiresInDays = days;
      }
      if (notes.trim()) {
        params.notes = notes.trim();
      }

      const vouchers = await onGenerate(params);
      setGeneratedVouchers(vouchers);
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to generate vouchers');
    } finally {
      setLoading(false);
    }
  };

  const handleCopyCodes = async () => {
    if (!generatedVouchers) return;
    const codes = generatedVouchers.map(v => v.code).join('\n');
    await navigator.clipboard.writeText(codes);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="bg-white dark:bg-[#1c1c1e] rounded-2xl shadow-2xl w-full max-w-md border border-black/[0.04] dark:border-white/[0.08]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-6">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-4">
            {generatedVouchers ? 'Generated Vouchers' : 'Generate Vouchers'}
          </h2>

          {generatedVouchers ? (
            <div className="space-y-4">
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Successfully generated {generatedVouchers.length} voucher{generatedVouchers.length !== 1 ? 's' : ''}:
              </p>
              <div className="bg-gray-50 dark:bg-white/5 rounded-xl p-3 max-h-60 overflow-y-auto space-y-1">
                {generatedVouchers.map((v) => (
                  <div key={v.id} className="font-mono text-sm text-gray-900 dark:text-white py-1">
                    {v.code}
                  </div>
                ))}
              </div>
              <div className="flex gap-3">
                <button
                  onClick={handleCopyCodes}
                  className="flex-1 px-4 py-2.5 bg-blue-500 text-white rounded-xl text-sm font-medium hover:bg-blue-600 transition-colors"
                >
                  {copied ? 'Copied!' : 'Copy All Codes'}
                </button>
                <button
                  onClick={onClose}
                  className="flex-1 px-4 py-2.5 bg-gray-100 dark:bg-white/10 text-gray-700 dark:text-gray-300 rounded-xl text-sm font-medium hover:bg-gray-200 dark:hover:bg-white/15 transition-colors"
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Number of vouchers
                </label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={count}
                  onChange={(e) => setCount(Math.min(100, Math.max(1, parseInt(e.target.value) || 1)))}
                  className="w-full px-3 py-2 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-sm text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Expires in (days)
                  <span className="text-gray-400 dark:text-gray-500 font-normal ml-1">optional</span>
                </label>
                <input
                  type="number"
                  min={1}
                  max={365}
                  placeholder="Never expires"
                  value={expiresInDays}
                  onChange={(e) => setExpiresInDays(e.target.value)}
                  className="w-full px-3 py-2 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-sm text-gray-900 dark:text-white placeholder-gray-400 focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Notes
                  <span className="text-gray-400 dark:text-gray-500 font-normal ml-1">optional</span>
                </label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Internal notes..."
                  rows={2}
                  className="w-full px-3 py-2 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-sm text-gray-900 dark:text-white placeholder-gray-400 focus:ring-2 focus:ring-blue-500 focus:border-transparent resize-none"
                />
              </div>

              {error && (
                <p className="text-sm text-red-500">{error}</p>
              )}

              <div className="flex gap-3 pt-2">
                <button
                  onClick={handleGenerate}
                  disabled={loading}
                  className="flex-1 px-4 py-2.5 bg-blue-500 text-white rounded-xl text-sm font-medium hover:bg-blue-600 transition-colors disabled:opacity-50"
                >
                  {loading ? 'Generating...' : `Generate ${count} Voucher${count !== 1 ? 's' : ''}`}
                </button>
                <button
                  onClick={onClose}
                  className="px-4 py-2.5 bg-gray-100 dark:bg-white/10 text-gray-700 dark:text-gray-300 rounded-xl text-sm font-medium hover:bg-gray-200 dark:hover:bg-white/15 transition-colors"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
