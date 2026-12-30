// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../../context/AuthContext";
import {
  getApprovalHistory,
  getApprovalMedia,
  getMediaProxyUrl,
  reverseRejection,
  reverseApproval,
  getApprovalNotes,
  addApprovalNote,
  banFromHistory,
  type ApprovalHistoryEntry,
} from "../../api/moderationApi";

type StatusFilter = "all" | "approved" | "rejected";
const PAGE_SIZE = 25;

export default function ApprovalHistoryTab({ botId }: { botId: string | undefined }) {
  const [status, setStatus] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [page, setPage] = useState(0);
  const [openId, setOpenId] = useState<number | null>(null);

  // proper debounce: update `debounced` 300ms after the user stops typing
  useEffect(() => {
    const t = setTimeout(() => {
      setDebounced(search);
      setPage(0);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const { data, isLoading } = useQuery({
    queryKey: ["approval-history", botId, status, debounced, page],
    queryFn: () =>
      getApprovalHistory({
        status,
        q: debounced || undefined,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
      }),
    enabled: !!botId,
    staleTime: 1000 * 30,
  });

  const rows = data?.approvals ?? [];
  const total = data?.total ?? 0;
  const maxPage = Math.max(0, Math.ceil(total / PAGE_SIZE) - 1);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {(["all", "approved", "rejected"] as StatusFilter[]).map((s) => (
          <button
            key={s}
            onClick={() => {
              setStatus(s);
              setPage(0);
            }}
            className={`px-3 py-1.5 rounded-lg text-[13px] border transition-colors ${
              status === s
                ? "bg-indigo-500/15 border-indigo-500/25 text-white"
                : "bg-white/[0.04] border-white/[0.08] text-slate-400 hover:text-slate-200"
            }`}
          >
            {s === "all" ? "All" : s === "approved" ? "Approved" : "Rejected"}
          </button>
        ))}
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search alias or Telegram ID…"
          className="ml-auto px-3 py-1.5 rounded-lg bg-white/[0.04] border border-white/[0.08] text-[13px] text-slate-200 placeholder:text-slate-500 w-64"
        />
      </div>

      {isLoading ? (
        <div className="text-slate-400 text-sm py-8 text-center">Loading…</div>
      ) : rows.length === 0 ? (
        <div className="text-slate-400 text-sm py-8 text-center">No resolved approvals found.</div>
      ) : (
        <div className="divide-y divide-white/[0.06] rounded-lg border border-white/[0.08] overflow-hidden">
          {rows.map((row) => (
            <HistoryRow
              key={row.id}
              row={row}
              botId={botId}
              isOpen={openId === row.id}
              onToggle={() => setOpenId(openId === row.id ? null : row.id)}
            />
          ))}
        </div>
      )}

      <div className="flex items-center justify-between text-[13px] text-slate-400">
        <span>
          {total} result{total === 1 ? "" : "s"}
        </span>
        <div className="flex items-center gap-2">
          <button
            disabled={page === 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            className="px-3 py-1 rounded border border-white/[0.08] disabled:opacity-40"
          >
            Prev
          </button>
          <span>
            Page {page + 1} / {maxPage + 1}
          </span>
          <button
            disabled={page >= maxPage}
            onClick={() => setPage((p) => Math.min(maxPage, p + 1))}
            className="px-3 py-1 rounded border border-white/[0.08] disabled:opacity-40"
          >
            Next
          </button>
        </div>
      </div>
    </div>
  );
}

function HistoryRow({
  row,
  botId,
  isOpen,
  onToggle,
}: {
  row: ApprovalHistoryEntry;
  botId: string | undefined;
  isOpen: boolean;
  onToggle: () => void;
}) {
  const { data: mediaData, isLoading: mediaLoading } = useQuery({
    queryKey: ["approval-media", row.id],
    queryFn: () => getApprovalMedia(row.id),
    enabled: isOpen && row.mediaCount > 0,
    staleTime: 1000 * 60 * 5,
  });

  const { hasPermission, isSuperAdmin } = useAuth();
  const canAct = isSuperAdmin || (botId ? hasPermission(botId, "moderation.actions") : false);
  const queryClient = useQueryClient();

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["approval-history"] });
    queryClient.invalidateQueries({ queryKey: ["approval-notes", row.id] });
  };

  const reverseRejMut = useMutation({ mutationFn: () => reverseRejection(row.id), onSuccess: invalidate });
  const reverseAppMut = useMutation({ mutationFn: (reason: string) => reverseApproval(row.id, reason), onSuccess: invalidate });
  const banMut = useMutation({ mutationFn: (reason: string) => banFromHistory(row.id, reason), onSuccess: invalidate });
  const noteMut = useMutation({ mutationFn: (note: string) => addApprovalNote(row.id, note), onSuccess: invalidate });

  const { data: notesData } = useQuery({
    queryKey: ["approval-notes", row.id],
    queryFn: () => getApprovalNotes(row.id),
    enabled: isOpen,
  });

  return (
    <div className="bg-white/[0.02]">
      <button
        onClick={onToggle}
        className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-white/[0.03]"
      >
        <span
          className={`px-2 py-0.5 rounded text-[11px] font-medium ${
            row.status === "approved"
              ? "bg-emerald-500/15 text-emerald-300"
              : "bg-rose-500/15 text-rose-300"
          }`}
        >
          {row.status}
        </span>
        <span className="text-slate-200 text-sm font-medium">{row.alias || "(no alias)"}</span>
        <span className="text-slate-500 text-[12px]">TG {row.telegramId ?? "?"}</span>
        <span className="text-slate-500 text-[12px]">{row.mediaCount} media</span>
        {row.isArchived && <span className="text-amber-400/70 text-[11px]">archived</span>}
        <span className="ml-auto text-slate-500 text-[12px]">
          {row.updatedAt
            ? new Date(row.updatedAt).toLocaleString()
            : new Date(row.createdAt).toLocaleString()}
        </span>
      </button>

      {isOpen && (
        <div className="px-4 pb-4 space-y-3 text-[13px]">
          <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-slate-400">
            <div>
              Submitted:{" "}
              <span className="text-slate-200">{new Date(row.createdAt).toLocaleString()}</span>
            </div>
            <div>
              Reviewer: <span className="text-slate-200">{row.reviewerAlias || "—"}</span>
            </div>
            {row.status === "rejected" && (
              <div className="col-span-2">
                Reason: <span className="text-slate-200">{row.rejectionReasonText || "—"}</span>
              </div>
            )}
            {row.introductionText && (
              <div className="col-span-2">
                Intro: <span className="text-slate-200">{row.introductionText}</span>
              </div>
            )}
          </div>

          {row.mediaCount > 0 && (
            <div>
              {mediaLoading ? (
                <div className="text-slate-500">Loading media…</div>
              ) : !mediaData?.media?.length ? (
                <div className="text-slate-500">Media no longer available.</div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {mediaData.media.map((m, i) => (
                    <a
                      key={m.id ?? i}
                      href={getMediaProxyUrl(m.fileId, false, m.sourceBotId)}
                      target="_blank"
                      rel="noreferrer"
                      className="px-2 py-1 rounded bg-white/[0.05] border border-white/[0.08] text-slate-300 text-[12px]"
                    >
                      {m.type || "file"} #{i + 1}
                    </a>
                  ))}
                </div>
              )}
            </div>
          )}

          {canAct && (
            <div className="space-y-3 pt-2 border-t border-white/[0.06]">
              <div className="flex flex-wrap gap-2">
                {row.status === "rejected" && (
                  <button
                    onClick={() => { if (window.confirm(`Re-approve ${row.alias || "this user"}? They will be restored to the lobby.`)) reverseRejMut.mutate(); }}
                    disabled={reverseRejMut.isPending}
                    className="px-3 py-1.5 rounded-lg bg-emerald-500/15 text-emerald-300 text-[12px] border border-emerald-500/25 disabled:opacity-50"
                  >
                    Re-approve (reverse rejection)
                  </button>
                )}
                {row.status === "approved" && (
                  <button
                    onClick={() => { const r = window.prompt("Reason for reversing this approval?"); if (r) reverseAppMut.mutate(r); }}
                    disabled={reverseAppMut.isPending}
                    className="px-3 py-1.5 rounded-lg bg-amber-500/15 text-amber-300 text-[12px] border border-amber-500/25 disabled:opacity-50"
                  >
                    Reverse approval
                  </button>
                )}
                <button
                  onClick={() => { const r = window.prompt("Ban reason?"); if (r !== null) banMut.mutate(r || "Banned from approval history"); }}
                  disabled={banMut.isPending}
                  className="px-3 py-1.5 rounded-lg bg-rose-500/15 text-rose-300 text-[12px] border border-rose-500/25 disabled:opacity-50"
                >
                  Ban
                </button>
              </div>

              <div className="space-y-2">
                <div className="text-slate-400 text-[12px] font-medium">Review notes</div>
                {(notesData?.notes ?? []).map((n) => (
                  <div key={n.id} className="text-[12px] text-slate-300 bg-white/[0.03] rounded px-2 py-1">
                    <span className="text-slate-500">{n.admin_alias || "admin"} · {new Date(n.created_at).toLocaleString()}</span>
                    <div>{n.note}</div>
                  </div>
                ))}
                <NoteInput onSubmit={(t) => noteMut.mutate(t)} pending={noteMut.isPending} />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function NoteInput({ onSubmit, pending }: { onSubmit: (t: string) => void; pending: boolean }) {
  const [text, setText] = useState("");
  return (
    <div className="flex gap-2">
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Add a note…"
        className="flex-1 px-2 py-1 rounded bg-white/[0.04] border border-white/[0.08] text-[12px] text-slate-200"
      />
      <button
        onClick={() => { if (text.trim()) { onSubmit(text.trim()); setText(""); } }}
        disabled={pending || !text.trim()}
        className="px-3 py-1 rounded bg-indigo-500/15 text-indigo-300 text-[12px] border border-indigo-500/25 disabled:opacity-50"
      >
        Save
      </button>
    </div>
  );
}
