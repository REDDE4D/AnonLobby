// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { PageHeader, Card, Button, Badge, Input, Modal } from '../components/ui';
import {
  listBotProfiles,
  createBotProfile,
  updateBotProfile,
  deleteBotProfile,
  uploadProfilePicture,
  clearProfilePicture,
  profilePictureUrl,
  type BotProfile,
  type BotProfileInput,
  type BotCommandSpec,
  type BotPrivacyMode,
  type BotJoinGroupsMode,
  type BotInlineMode,
} from '../api/botProfileApi';

const formatDate = (ms: number) => new Date(ms).toLocaleString();

export default function BotProfilesPage() {
  const qc = useQueryClient();
  const [showEditor, setShowEditor] = useState(false);
  const [editing, setEditing] = useState<BotProfile | null>(null);
  const [deleting, setDeleting] = useState<BotProfile | null>(null);

  const profilesQuery = useQuery({ queryKey: ['bot-profiles'], queryFn: listBotProfiles });

  const deleteMut = useMutation({
    mutationFn: (id: string) => deleteBotProfile(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['bot-profiles'] });
      setDeleting(null);
    },
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Bot Profiles"
        description="Reusable bot-settings templates — name, description, commands, profile picture. Apply them after creating a bot to skip the BotFather dance every time."
        actions={
          <Button variant="primary" onClick={() => { setEditing(null); setShowEditor(true); }}>
            New profile
          </Button>
        }
      />

      <Card>
        <div className="p-4">
          {profilesQuery.isLoading ? (
            <div className="text-slate-500 text-[13px]">Loading…</div>
          ) : profilesQuery.data && profilesQuery.data.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {profilesQuery.data.map((p) => (
                <div key={p.id} className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-4 space-y-3">
                  <div className="flex items-start gap-3">
                    {p.hasPicture ? (
                      <img
                        src={profilePictureUrl(p.id, p.pictureUploadedAt)}
                        alt=""
                        className="w-14 h-14 rounded-full object-cover bg-white/[0.04] border border-white/[0.06]"
                      />
                    ) : (
                      <div className="w-14 h-14 rounded-full bg-white/[0.04] border border-dashed border-white/[0.12] flex items-center justify-center text-[10px] text-slate-500">
                        no pic
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="font-semibold text-white truncate">{p.label}</h3>
                      </div>
                      {p.name && (
                        <p className="text-[13px] text-slate-300 truncate">{p.name}</p>
                      )}
                      {p.aboutText && (
                        <p className="text-[12px] text-slate-500 truncate mt-0.5">{p.aboutText}</p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    {p.commands.length > 0 && <Badge variant="info">{p.commands.length} cmd{p.commands.length === 1 ? '' : 's'}</Badge>}
                    {p.privacy !== 'unset' && <Badge variant="neutral">privacy: {p.privacy}</Badge>}
                    {p.joinGroups !== 'unset' && <Badge variant="neutral">groups: {p.joinGroups}</Badge>}
                    {p.inline !== 'unset' && <Badge variant="neutral">inline: {p.inline}</Badge>}
                  </div>

                  <p className="text-[11px] text-slate-500">Updated {formatDate(p.updatedAt)}</p>

                  <div className="flex gap-2 pt-2 border-t border-white/[0.04]">
                    <Button variant="secondary" size="sm" onClick={() => { setEditing(p); setShowEditor(true); }}>
                      Edit
                    </Button>
                    <Button variant="danger" size="sm" onClick={() => setDeleting(p)}>
                      Delete
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-slate-500 text-[13px]">
              No profiles yet. Create one to template your bot's name, description, commands and profile picture.
            </div>
          )}
        </div>
      </Card>

      {showEditor && (
        <ProfileEditorModal
          existing={editing}
          onClose={() => setShowEditor(false)}
          onSaved={() => {
            qc.invalidateQueries({ queryKey: ['bot-profiles'] });
            setShowEditor(false);
          }}
        />
      )}

      {deleting && (
        <Modal
          isOpen
          onClose={() => setDeleting(null)}
          title="Delete profile?"
          footer={
            <>
              <Button variant="ghost" onClick={() => setDeleting(null)}>Cancel</Button>
              <Button variant="danger" onClick={() => deleteMut.mutate(deleting.id)} disabled={deleteMut.isPending}>
                {deleteMut.isPending ? 'Deleting…' : 'Delete'}
              </Button>
            </>
          }
        >
          <p className="text-[13px] text-slate-300">
            Delete <span className="text-white font-medium">{deleting.label}</span>? Bots already created with
            this profile keep their settings — only the template is removed.
          </p>
        </Modal>
      )}
    </div>
  );
}

// ============================================================================
// Editor modal
// ============================================================================

function ProfileEditorModal({
  existing,
  onClose,
  onSaved,
}: {
  existing: BotProfile | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const qc = useQueryClient();
  const [label, setLabel] = useState(existing?.label || '');
  const [name, setName] = useState(existing?.name || '');
  const [description, setDescription] = useState(existing?.description || '');
  const [aboutText, setAboutText] = useState(existing?.aboutText || '');
  const [commands, setCommands] = useState<BotCommandSpec[]>(existing?.commands || []);
  const [privacy, setPrivacy] = useState<BotPrivacyMode>(existing?.privacy || 'unset');
  const [joinGroups, setJoinGroups] = useState<BotJoinGroupsMode>(existing?.joinGroups || 'unset');
  const [inline, setInline] = useState<BotInlineMode>(existing?.inline || 'unset');
  const [inlinePlaceholder, setInlinePlaceholder] = useState(existing?.inlinePlaceholder || '');
  const [usernamePattern, setUsernamePattern] = useState(existing?.usernamePattern || '');
  const [usernameNextNumber, setUsernameNextNumber] = useState<string>(
    existing?.usernameNextNumber !== undefined ? String(existing.usernameNextNumber) : '',
  );
  const [error, setError] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(existing?.id || null);

  const usernamePreview = (() => {
    if (!usernamePattern.includes('*')) return null;
    const n = parseInt(usernameNextNumber, 10);
    if (!Number.isFinite(n)) return null;
    return usernamePattern.replace('*', String(n));
  })();

  const buildInput = (): BotProfileInput => {
    const parsedNumber = parseInt(usernameNextNumber, 10);
    return {
      label: label.trim(),
      name: name.trim() || undefined,
      description: description || undefined,
      aboutText: aboutText || undefined,
      commands: commands.filter((c) => c.command.trim() && c.description.trim()),
      privacy,
      joinGroups,
      inline,
      inlinePlaceholder: inlinePlaceholder.trim() || undefined,
      usernamePattern: usernamePattern.trim() || undefined,
      usernameNextNumber: Number.isFinite(parsedNumber) ? parsedNumber : undefined,
    };
  };

  const saveMut = useMutation({
    mutationFn: () => existing
      ? updateBotProfile(existing.id, buildInput())
      : createBotProfile(buildInput()),
    onSuccess: (profile) => {
      setSavedId(profile.id);
      qc.invalidateQueries({ queryKey: ['bot-profiles'] });
    },
    onError: (err: any) => setError(err.response?.data?.error || 'Save failed'),
  });

  const handleSaveAndClose = async () => {
    setError(null);
    if (!label.trim()) { setError('Label is required'); return; }
    await saveMut.mutateAsync();
    onSaved();
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={existing ? `Edit "${existing.label}"` : 'New bot profile'}
      size="xl"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Close</Button>
          <Button variant="primary" onClick={handleSaveAndClose} disabled={saveMut.isPending}>
            {saveMut.isPending ? 'Saving…' : 'Save'}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <Input label="Template label *" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Anon lobby v3 default" />

        <Input
          label="Bot display name (max 64)"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Anon Lobby"
        />

        <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-3 space-y-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-400 uppercase tracking-wide">
              Auto-incrementing username
            </label>
            <p className="text-[12px] text-slate-500 mt-0.5">
              Pattern with one <code>*</code> as the version slot. Set the starting number once — it bumps
              automatically each time a bot is minted from this profile.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-[1fr_140px_1fr] gap-3 items-end">
            <Input
              label="Pattern"
              value={usernamePattern}
              onChange={(e) => setUsernamePattern(e.target.value)}
              placeholder="anonlobbyV*Bot"
            />
            <Input
              label="Next number"
              value={usernameNextNumber}
              onChange={(e) => setUsernameNextNumber(e.target.value.replace(/[^\d]/g, ''))}
              placeholder="1"
              inputMode="numeric"
            />
            <div>
              <label className="block text-[11px] font-medium text-slate-400 uppercase tracking-wide mb-1">
                Preview
              </label>
              <div className="px-3 py-2 text-[13px] bg-white/[0.02] border border-white/[0.06] rounded-lg text-slate-300 font-mono truncate">
                {usernamePreview || <span className="text-slate-500 italic">— add a pattern with * and a number —</span>}
              </div>
            </div>
          </div>
          {usernamePattern.trim() && !usernamePattern.includes('*') && (
            <p className="text-[12px] text-amber-400">Pattern must contain exactly one <code>*</code>.</p>
          )}
          {usernamePattern.includes('*') && (usernamePattern.match(/\*/g) || []).length > 1 && (
            <p className="text-[12px] text-amber-400">Pattern must contain exactly one <code>*</code>.</p>
          )}
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-400 uppercase tracking-wide mb-1">
            About text — short bio shown in profile (max 120)
          </label>
          <textarea
            value={aboutText}
            onChange={(e) => setAboutText(e.target.value.slice(0, 120))}
            rows={2}
            className="w-full px-3 py-2 text-[13px] bg-white/[0.04] border border-white/[0.1] rounded-lg text-white placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500/20 focus:border-indigo-500/40"
            placeholder="An anonymous chat lobby."
          />
          <p className="text-[11px] text-slate-500 mt-1">{aboutText.length}/120</p>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-400 uppercase tracking-wide mb-1">
            Description — long, shown in empty chat (max 512)
          </label>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value.slice(0, 512))}
            rows={4}
            className="w-full px-3 py-2 text-[13px] bg-white/[0.04] border border-white/[0.1] rounded-lg text-white placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500/20 focus:border-indigo-500/40"
            placeholder="Welcome! Send a message to join the lobby…"
          />
          <p className="text-[11px] text-slate-500 mt-1">{description.length}/512</p>
        </div>

        <CommandsEditor commands={commands} onChange={setCommands} />

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <ToggleField label="Privacy mode" value={privacy} onChange={(v) => setPrivacy(v as BotPrivacyMode)} options={[['unset', '— leave as is —'], ['on', 'On (only direct mentions)'], ['off', 'Off (all messages)']]} />
          <ToggleField label="Allow adding to groups" value={joinGroups} onChange={(v) => setJoinGroups(v as BotJoinGroupsMode)} options={[['unset', '— leave as is —'], ['enable', 'Enable'], ['disable', 'Disable']]} />
          <ToggleField label="Inline mode" value={inline} onChange={(v) => setInline(v as BotInlineMode)} options={[['unset', '— leave as is —'], ['enable', 'Enable'], ['disable', 'Disable']]} />
        </div>

        {inline === 'enable' && (
          <Input
            label="Inline placeholder"
            value={inlinePlaceholder}
            onChange={(e) => setInlinePlaceholder(e.target.value)}
            placeholder="e.g. search…"
          />
        )}

        {/* Picture is only attached after the profile has been saved (so we have an id) */}
        <PictureEditor profileId={savedId} existing={existing} requiresSaveFirst={!savedId} onChanged={() => qc.invalidateQueries({ queryKey: ['bot-profiles'] })} />

        {error && <p className="text-[13px] text-red-400">{error}</p>}
      </div>
    </Modal>
  );
}

// ============================================================================
// Commands editor
// ============================================================================

function CommandsEditor({
  commands,
  onChange,
}: {
  commands: BotCommandSpec[];
  onChange: (next: BotCommandSpec[]) => void;
}) {
  const addRow = () => onChange([...commands, { command: '', description: '' }]);
  const updateRow = (idx: number, patch: Partial<BotCommandSpec>) => {
    onChange(commands.map((c, i) => i === idx ? { ...c, ...patch } : c));
  };
  const removeRow = (idx: number) => onChange(commands.filter((_, i) => i !== idx));

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <label className="block text-[11px] font-medium text-slate-400 uppercase tracking-wide">
          Slash commands ({commands.length})
        </label>
        <Button variant="ghost" size="sm" onClick={addRow}>+ Add</Button>
      </div>
      <div className="space-y-2">
        {commands.map((c, idx) => (
          <div key={idx} className="grid grid-cols-[160px_1fr_auto] gap-2">
            <input
              value={c.command}
              onChange={(e) => updateRow(idx, { command: e.target.value.replace(/^\/+/, '').slice(0, 32) })}
              placeholder="start"
              className="px-3 py-2 text-[13px] bg-white/[0.04] border border-white/[0.1] rounded-lg text-white placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500/20 focus:border-indigo-500/40"
            />
            <input
              value={c.description}
              onChange={(e) => updateRow(idx, { description: e.target.value.slice(0, 256) })}
              placeholder="Begin onboarding"
              className="px-3 py-2 text-[13px] bg-white/[0.04] border border-white/[0.1] rounded-lg text-white placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500/20 focus:border-indigo-500/40"
            />
            <Button variant="ghost" size="sm" onClick={() => removeRow(idx)}>×</Button>
          </div>
        ))}
        {commands.length === 0 && (
          <p className="text-[12px] text-slate-500 italic">No commands yet — click “+ Add”.</p>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// Toggle field
// ============================================================================

function ToggleField({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: [string, string][];
}) {
  return (
    <div>
      <label className="block text-[11px] font-medium text-slate-400 uppercase tracking-wide mb-1">{label}</label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full px-3 py-2 text-[13px] bg-white/[0.04] border border-white/[0.1] rounded-lg text-white focus:outline-none focus:ring-1 focus:ring-indigo-500/20 focus:border-indigo-500/40"
      >
        {options.map(([v, l]) => (
          <option key={v} value={v}>{l}</option>
        ))}
      </select>
    </div>
  );
}

// ============================================================================
// Picture editor
// ============================================================================

function PictureEditor({
  profileId,
  existing,
  requiresSaveFirst,
  onChanged,
}: {
  profileId: string | null;
  existing: BotProfile | null;
  requiresSaveFirst: boolean;
  onChanged: () => void;
}) {
  const [hasPicture, setHasPicture] = useState(!!existing?.hasPicture);
  const [bust, setBust] = useState(existing?.pictureUploadedAt || 0);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setHasPicture(!!existing?.hasPicture);
    setBust(existing?.pictureUploadedAt || 0);
  }, [existing?.hasPicture, existing?.pictureUploadedAt]);

  const onFile = async (file: File) => {
    if (!profileId) return;
    setUploading(true);
    setError(null);
    try {
      await uploadProfilePicture(profileId, file);
      setHasPicture(true);
      setBust(Date.now());
      onChanged();
    } catch (err: any) {
      setError(err.response?.data?.error || 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  const onClear = async () => {
    if (!profileId) return;
    try {
      await clearProfilePicture(profileId);
      setHasPicture(false);
      onChanged();
    } catch (err: any) {
      setError(err.response?.data?.error || 'Clear failed');
    }
  };

  return (
    <div>
      <label className="block text-[11px] font-medium text-slate-400 uppercase tracking-wide mb-1">
        Profile picture (JPEG/PNG, max 5 MB — Telegram crops to a square)
      </label>
      {requiresSaveFirst ? (
        <p className="text-[12px] text-slate-500 italic">
          Save the profile first to attach a picture.
        </p>
      ) : (
        <div className="flex items-center gap-3">
          {hasPicture && profileId && (
            <img
              src={profilePictureUrl(profileId, bust)}
              alt=""
              className="w-16 h-16 rounded-full object-cover bg-white/[0.04] border border-white/[0.06]"
            />
          )}
          <input
            type="file"
            accept="image/jpeg,image/png"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); }}
            disabled={uploading}
            className="text-[13px] text-slate-300"
          />
          {hasPicture && (
            <Button variant="ghost" size="sm" onClick={onClear} disabled={uploading}>Remove</Button>
          )}
        </div>
      )}
      {error && <p className="text-[12px] text-red-400 mt-1">{error}</p>}
    </div>
  );
}
