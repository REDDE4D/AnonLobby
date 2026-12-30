// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { PageHeader, Card, Button, Badge, Input, Modal } from '../components/ui';
import {
  listTelegramAccounts,
  deleteTelegramAccount,
  refreshTelegramAccount,
  renameTelegramAccount,
  startPhoneLogin,
  verifyPhoneLogin,
  cancelPhoneLogin,
  importFromTdata,
  getApiCredentials,
  saveApiCredentials,
  getDisputePreviewAccount,
  saveDisputePreviewAccount,
  type TelegramAccount,
  type TelegramAccountStatus,
} from '../api/telegramAccountApi';

const statusBadgeVariant = (status: TelegramAccountStatus): 'success' | 'warning' | 'danger' | 'neutral' => {
  switch (status) {
    case 'active': return 'success';
    case 'frozen': return 'warning';
    case 'logged_out': return 'danger';
    case 'error': return 'danger';
    default: return 'neutral';
  }
};

const formatDate = (ms?: number) => (ms ? new Date(ms).toLocaleString() : '—');

export default function TelegramAccountsPage() {
  const qc = useQueryClient();
  const [showApiModal, setShowApiModal] = useState(false);
  const [showPhoneModal, setShowPhoneModal] = useState(false);
  const [showTdataModal, setShowTdataModal] = useState(false);
  const [renameTarget, setRenameTarget] = useState<TelegramAccount | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TelegramAccount | null>(null);
  const [reloginTarget, setReloginTarget] = useState<TelegramAccount | null>(null);

  const { data: accounts, isLoading } = useQuery({
    queryKey: ['telegram-accounts'],
    queryFn: listTelegramAccounts,
  });

  const { data: apiCreds } = useQuery({
    queryKey: ['telegram-api-credentials'],
    queryFn: getApiCredentials,
  });

  const refreshMutation = useMutation({
    mutationFn: (id: string) => refreshTelegramAccount(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['telegram-accounts'] }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteTelegramAccount(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['telegram-accounts'] });
      setDeleteTarget(null);
    },
  });

  const { data: previewAccountId } = useQuery({
    queryKey: ['dispute-preview-account'],
    queryFn: getDisputePreviewAccount,
  });

  const savePreviewAccountMutation = useMutation({
    mutationFn: (accountId: string | null) => saveDisputePreviewAccount(accountId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['dispute-preview-account'] }),
  });

  const apiConfigured = !!apiCreds?.configured;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Telegram Accounts"
        description="Saved Telethon user-account sessions used to drive @BotFather (one-click bot creation, token rotation)."
        actions={
          <>
            <Button variant="ghost" onClick={() => setShowApiModal(true)}>
              {apiConfigured ? 'Update API credentials' : 'Set API credentials'}
            </Button>
            <Button onClick={() => setShowTdataModal(true)} disabled={!apiConfigured}>Import tdata</Button>
            <Button variant="primary" onClick={() => setShowPhoneModal(true)} disabled={!apiConfigured}>
              Add account
            </Button>
          </>
        }
      />

      {!apiConfigured && (
        <Card>
          <div className="p-4 text-[13px] text-amber-300">
            Set your global Telegram <code className="text-amber-200">api_id</code> and{' '}
            <code className="text-amber-200">api_hash</code> first — get them at{' '}
            <a className="underline" href="https://my.telegram.org/apps" target="_blank" rel="noreferrer">
              my.telegram.org/apps
            </a>
            . They are encrypted at rest and shared by every saved account.
          </div>
        </Card>
      )}

      {apiConfigured && accounts && accounts.length > 0 && (
        <Card>
          <div className="p-4 space-y-2">
            <div className="text-[13px] font-medium text-white">Dispute media preview account</div>
            <p className="text-[12px] text-slate-400 max-w-[640px]">
              Which account downloads dispute media larger than 20&nbsp;MB (Telegram’s Bot API download cap).
              “Auto” uses the oldest active account. Dedicating one account here limits the blast radius if it
              gets rate-limited.
            </p>
            <select
              className="bg-white/[0.04] border border-white/[0.1] rounded-lg px-3 py-2 text-[13px] text-white min-w-[280px]"
              value={previewAccountId ?? ''}
              disabled={savePreviewAccountMutation.isPending}
              onChange={(e) => savePreviewAccountMutation.mutate(e.target.value || null)}
            >
              <option value="">Auto (oldest active account)</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label} ({a.status})
                </option>
              ))}
            </select>
          </div>
        </Card>
      )}

      <Card>
        <div className="p-4">
          {isLoading ? (
            <div className="text-slate-500 text-[13px]">Loading…</div>
          ) : accounts && accounts.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead className="text-left text-slate-500 text-[11px] uppercase tracking-wide border-b border-white/[0.06]">
                  <tr>
                    <th className="py-2 pr-4">Label</th>
                    <th className="py-2 pr-4">Phone</th>
                    <th className="py-2 pr-4">Telegram ID</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 pr-4">Bots</th>
                    <th className="py-2 pr-4">Last used</th>
                    <th className="py-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {accounts.map((a) => (
                    <tr key={a.id} className="border-b border-white/[0.04]">
                      <td className="py-2 pr-4 text-white">{a.label}</td>
                      <td className="py-2 pr-4 text-slate-400">{a.phoneNumber}</td>
                      <td className="py-2 pr-4 text-slate-400">{a.telegramUserId}</td>
                      <td className="py-2 pr-4">
                        <Badge variant={statusBadgeVariant(a.status)}>{a.status}</Badge>
                        {a.statusMessage && (
                          <div className="text-[11px] text-slate-500 mt-1 max-w-[260px]">{a.statusMessage}</div>
                        )}
                      </td>
                      <td className="py-2 pr-4 text-slate-300">{a.botsCreatedCount}/{a.botCap}</td>
                      <td className="py-2 pr-4 text-slate-400">{formatDate(a.lastUsedAt)}</td>
                      <td className="py-2 text-right">
                        <div className="flex justify-end gap-2 flex-wrap">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => refreshMutation.mutate(a.id)}
                            disabled={refreshMutation.isPending && refreshMutation.variables === a.id}
                          >
                            Refresh
                          </Button>
                          <Button
                            variant={a.status === 'active' ? 'ghost' : 'warning'}
                            size="sm"
                            onClick={() => setReloginTarget(a)}
                            title="Refresh this account's Telegram session via phone-code login"
                          >
                            Re-login
                          </Button>
                          <Button variant="ghost" size="sm" onClick={() => setRenameTarget(a)}>
                            Rename
                          </Button>
                          <Button variant="danger" size="sm" onClick={() => setDeleteTarget(a)}>
                            Delete
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="text-slate-500 text-[13px]">
              No Telegram accounts saved yet. Add one to enable one-click bot creation.
            </div>
          )}
        </div>
      </Card>

      {showApiModal && (
        <ApiCredentialsModal
          configured={apiConfigured}
          existingApiId={apiCreds?.apiId}
          onClose={() => setShowApiModal(false)}
          onSaved={() => {
            qc.invalidateQueries({ queryKey: ['telegram-api-credentials'] });
            setShowApiModal(false);
          }}
        />
      )}

      {showPhoneModal && (
        <PhoneLoginModal
          onClose={() => setShowPhoneModal(false)}
          onAdded={() => {
            qc.invalidateQueries({ queryKey: ['telegram-accounts'] });
            setShowPhoneModal(false);
          }}
        />
      )}

      {reloginTarget && (
        <PhoneLoginModal
          existing={reloginTarget}
          onClose={() => setReloginTarget(null)}
          onAdded={() => {
            qc.invalidateQueries({ queryKey: ['telegram-accounts'] });
            setReloginTarget(null);
          }}
        />
      )}

      {showTdataModal && (
        <TdataImportModal
          onClose={() => setShowTdataModal(false)}
          onAdded={() => {
            qc.invalidateQueries({ queryKey: ['telegram-accounts'] });
            setShowTdataModal(false);
          }}
        />
      )}

      {renameTarget && (
        <RenameModal
          account={renameTarget}
          onClose={() => setRenameTarget(null)}
          onSaved={() => {
            qc.invalidateQueries({ queryKey: ['telegram-accounts'] });
            setRenameTarget(null);
          }}
        />
      )}

      {deleteTarget && (
        <Modal
          isOpen
          onClose={() => setDeleteTarget(null)}
          title="Delete Telegram account?"
          footer={
            <>
              <Button variant="ghost" onClick={() => setDeleteTarget(null)}>Cancel</Button>
              <Button
                variant="danger"
                onClick={() => deleteMutation.mutate(deleteTarget.id)}
                disabled={deleteMutation.isPending}
              >
                {deleteMutation.isPending ? 'Deleting…' : 'Delete'}
              </Button>
            </>
          }
        >
          <p className="text-[13px] text-slate-300">
            This deletes the saved Telethon session for{' '}
            <span className="text-white font-medium">{deleteTarget.label}</span> ({deleteTarget.phoneNumber}).
            Bots already created with this account will keep running — you just lose the ability to mint new
            tokens or rotate existing ones with this identity. You can re-add it later via phone-code login.
          </p>
        </Modal>
      )}
    </div>
  );
}

// ============================================================================
// API credentials modal
// ============================================================================

function ApiCredentialsModal({
  configured,
  existingApiId,
  onClose,
  onSaved,
}: {
  configured: boolean;
  existingApiId?: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [apiId, setApiId] = useState(existingApiId ? String(existingApiId) : '');
  const [apiHash, setApiHash] = useState('');
  const [error, setError] = useState('');

  const mutation = useMutation({
    mutationFn: () => saveApiCredentials(parseInt(apiId, 10), apiHash.trim()),
    onSuccess: onSaved,
    onError: (err: any) => setError(err.response?.data?.error || 'Failed to save'),
  });

  const submit = () => {
    setError('');
    const id = parseInt(apiId, 10);
    if (!id || isNaN(id)) { setError('api_id must be a number'); return; }
    if (apiHash.trim().length < 16) { setError('api_hash looks too short'); return; }
    mutation.mutate();
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={configured ? 'Update Telegram API credentials' : 'Set Telegram API credentials'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit} disabled={mutation.isPending}>
            {mutation.isPending ? 'Saving…' : 'Save'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-[13px] text-slate-400">
          Get these at{' '}
          <a className="underline text-indigo-300" href="https://my.telegram.org/apps" target="_blank" rel="noreferrer">
            my.telegram.org/apps
          </a>
          . They are global — every saved account uses them.
        </p>
        <Input
          label="api_id"
          value={apiId}
          onChange={(e) => setApiId(e.target.value)}
          placeholder="e.g. 24025605"
          inputMode="numeric"
        />
        <Input
          label="api_hash"
          value={apiHash}
          onChange={(e) => setApiHash(e.target.value)}
          placeholder={configured ? '(unchanged unless you type a new value)' : '32-character hex string'}
          type="password"
        />
        {error && <p className="text-[12px] text-red-400">{error}</p>}
      </div>
    </Modal>
  );
}

// ============================================================================
// Phone-code login modal
// ============================================================================

function PhoneLoginModal({
  onClose,
  onAdded,
  existing,
}: {
  onClose: () => void;
  onAdded: () => void;
  /** When set, this is a re-login flow for an already-saved account. The
   *  resulting telegramUserId is required to match `existing.telegramUserId`. */
  existing?: TelegramAccount;
}) {
  const isRelogin = !!existing;
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [phone, setPhone] = useState(existing?.phoneNumber || '');
  const [pendingId, setPendingId] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [label, setLabel] = useState(existing?.label || '');
  const [error, setError] = useState('');
  const [needPassword, setNeedPassword] = useState(false);

  const startMut = useMutation({
    mutationFn: () => startPhoneLogin(phone.trim()),
    onSuccess: (res) => {
      if (res.ok && res.pendingId) {
        setPendingId(res.pendingId);
        setStep('code');
        setError('');
      } else {
        if (res.error === 'flood_wait') {
          setError(`Telegram asked us to wait ${res.seconds}s before retrying.`);
        } else {
          setError(res.message || res.error || 'Failed to send login code');
        }
      }
    },
    onError: (err: any) => setError(err.response?.data?.error || 'Failed to start login'),
  });

  const verifyMut = useMutation({
    mutationFn: () => verifyPhoneLogin({
      pendingId,
      code: code.trim(),
      password: needPassword ? password : undefined,
      label: label.trim() || phone,
      expectedTelegramUserId: existing?.telegramUserId,
    }),
    onSuccess: (res) => {
      if (res.ok) {
        onAdded();
      } else {
        if (res.error === 'password_required') {
          setNeedPassword(true);
          setError('This account has 2FA — supply the cloud password.');
        } else if (res.error === 'wrong_account') {
          setError(
            (res.message || 'This phone now belongs to a different Telegram user.')
            + ' Cancel and use "Add account" instead to add it as a new account.',
          );
        } else {
          setError(res.message || res.error || 'Verification failed');
        }
      }
    },
    onError: (err: any) => setError(err.response?.data?.error || 'Verification failed'),
  });

  const handleClose = () => {
    if (pendingId) cancelPhoneLogin(pendingId).catch(() => {});
    onClose();
  };

  const title = isRelogin
    ? `Re-login "${existing!.label}" (${existing!.phoneNumber})`
    : 'Add Telegram account (phone login)';

  return (
    <Modal
      isOpen
      onClose={handleClose}
      title={title}
      footer={
        step === 'phone' ? (
          <>
            <Button variant="ghost" onClick={handleClose}>Cancel</Button>
            <Button
              variant="primary"
              onClick={() => { setError(''); startMut.mutate(); }}
              disabled={startMut.isPending || !phone.trim()}
            >
              {startMut.isPending ? 'Sending code…' : 'Send code'}
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={handleClose}>Cancel</Button>
            <Button
              variant="primary"
              onClick={() => { setError(''); verifyMut.mutate(); }}
              disabled={verifyMut.isPending || !code.trim()}
            >
              {verifyMut.isPending ? 'Verifying…' : 'Verify'}
            </Button>
          </>
        )
      }
    >
      {step === 'phone' ? (
        <div className="space-y-4">
          {isRelogin ? (
            <p className="text-[13px] text-amber-300">
              Re-authenticating <span className="text-white font-medium">{existing!.label}</span>. Telegram
              will send a login code to the number below. After verification, the saved session is
              refreshed; bots and the audit trail keep their existing account ID.
            </p>
          ) : (
            <p className="text-[13px] text-slate-400">
              Telegram will send a login code to this number (in the official app for active sessions, or as SMS).
            </p>
          )}
          <Input
            label="Phone number (E.164)"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+491761234567"
            autoFocus
          />
          {error && <p className="text-[12px] text-red-400">{error}</p>}
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-[13px] text-slate-400">
            Code sent to <span className="text-white font-medium">{phone}</span>.
          </p>
          <Input
            label="Login code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="12345"
            inputMode="numeric"
            autoFocus
          />
          {needPassword && (
            <Input
              label="Two-step verification password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              type="password"
              placeholder="Cloud password"
            />
          )}
          <Input
            label="Label (shown in dashboard)"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="e.g. Work account"
          />
          {error && <p className="text-[12px] text-red-400">{error}</p>}
        </div>
      )}
    </Modal>
  );
}

// ============================================================================
// tdata import modal
// ============================================================================

function TdataImportModal({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [label, setLabel] = useState('');
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState('');

  const mutation = useMutation({
    mutationFn: () => {
      if (!file) throw new Error('Select a tdata zip first');
      return importFromTdata({ file, label: label.trim() || file.name, passcode: passcode || undefined });
    },
    onSuccess: (res) => {
      if (res.ok) onAdded();
      else setError(res.message || res.error || 'tdata import failed');
    },
    onError: (err: any) => setError(err.response?.data?.error || 'tdata import failed'),
  });

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Import account from tdata zip"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            onClick={() => { setError(''); mutation.mutate(); }}
            disabled={mutation.isPending || !file}
          >
            {mutation.isPending ? 'Importing…' : 'Import'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-[13px] text-slate-400">
          Zip the <code>tdata</code> folder from a Telegram Desktop install (max 100 MB) and upload it. The
          server runs <code>opentele</code> to convert it to a Telethon session and discards the upload.
        </p>
        <div className="space-y-1.5">
          <label className="block text-[11px] font-medium text-slate-400 uppercase tracking-wide">tdata.zip</label>
          <input
            type="file"
            accept=".zip,application/zip"
            onChange={(e) => setFile(e.target.files?.[0] || null)}
            className="block text-[13px] text-slate-300"
          />
        </div>
        <Input
          label="Label"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="e.g. Personal phone"
        />
        <Input
          label="Local passcode (only if your Telegram Desktop is locked)"
          value={passcode}
          onChange={(e) => setPasscode(e.target.value)}
          type="password"
          placeholder="(leave blank if not set)"
        />
        {error && <p className="text-[12px] text-red-400">{error}</p>}
      </div>
    </Modal>
  );
}

// ============================================================================
// Rename modal
// ============================================================================

function RenameModal({
  account,
  onClose,
  onSaved,
}: {
  account: TelegramAccount;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [label, setLabel] = useState(account.label);
  const [error, setError] = useState('');
  const mutation = useMutation({
    mutationFn: () => renameTelegramAccount(account.id, label.trim()),
    onSuccess: onSaved,
    onError: (err: any) => setError(err.response?.data?.error || 'Failed to rename'),
  });

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Rename account"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            onClick={() => { setError(''); mutation.mutate(); }}
            disabled={mutation.isPending || !label.trim()}
          >
            {mutation.isPending ? 'Saving…' : 'Save'}
          </Button>
        </>
      }
    >
      <Input label="Label" value={label} onChange={(e) => setLabel(e.target.value)} autoFocus />
      {error && <p className="text-[12px] text-red-400 mt-2">{error}</p>}
    </Modal>
  );
}
