import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Users, Crown, Lock, X } from 'lucide-react';
import type { JamSession } from '../../types';

export function JamControlPolicySwitcher({
  session,
  onSet,
  onSetInvited,
}: {
  session: JamSession;
  onSet: (policy: 'everyone' | 'host' | 'invited') => void;
  onSetInvited: (usernames: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const policy = session.controlPolicy || 'everyone';
  const invited = new Set(session.controllerUsernames || [session.hostUsername]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const policyLabel =
    policy === 'everyone' ? 'همه اعضا' : policy === 'host' ? 'فقط میزبان' : 'افراد منتخب';

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="min-h-[38px] min-w-[38px] sm:min-w-0 sm:min-h-[44px] px-2 sm:px-4 inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--kh-bg-surface)] hover:bg-[var(--kh-bg-hover)] text-[var(--kh-text-primary)] text-xs font-bold border border-[var(--kh-border-default)] transition-colors cursor-pointer"
        aria-label="تنظیمات دسترسی پخش"
        title="چه کسانی کنترل پخش را در دست داشته باشند؟"
      >
        {policy === 'everyone' ? (
          <Users size={16} className="text-[var(--kh-accent)]" />
        ) : policy === 'host' ? (
          <Crown size={16} className="text-[var(--kh-accent)]" />
        ) : (
          <Lock size={16} className="text-[var(--kh-accent)]" />
        )}
        <span className="hidden sm:inline">{policyLabel}</span>
      </button>

      {open && typeof document !== 'undefined'
        ? createPortal(
            <div
              className="fixed inset-0 z-[220] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
              onClick={() => setOpen(false)}
              role="presentation"
              dir="rtl"
            >
              <div
                className="w-full max-w-sm bg-[var(--kh-bg-elevated)] border border-[var(--kh-border-accent)] rounded-2xl shadow-2xl p-5"
                onClick={(e) => e.stopPropagation()}
                role="dialog"
                aria-modal="true"
                aria-labelledby="jam-controls-title"
              >
                <div className="flex items-center justify-between gap-3 mb-4">
                  <h3
                    id="jam-controls-title"
                    className="text-sm font-black text-[var(--kh-text-primary)]"
                  >
                    چه کسانی می‌توانند پخش را کنترل کنند؟
                  </h3>
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="min-h-[44px] min-w-[44px] -ml-2 rounded-xl hover:bg-[var(--kh-bg-hover)] text-[var(--kh-text-secondary)] hover:text-[var(--kh-text-primary)] flex items-center justify-center cursor-pointer"
                    aria-label="بستن"
                  >
                    <X size={18} />
                  </button>
                </div>

                <div className="space-y-2">
                  {[
                    {
                      id: 'everyone' as const,
                      label: 'همه اعضای اتاق',
                      hint: 'هر کسی می‌تواند پخش را متوقف، رد یا انتخاب کند.',
                      icon: <Users size={16} />,
                    },
                    {
                      id: 'host' as const,
                      label: 'فقط من (میزبان)',
                      hint: 'فقط میزبان اتاق پخش را هدایت می‌کند.',
                      icon: <Crown size={16} />,
                    },
                    {
                      id: 'invited' as const,
                      label: 'افراد منتخب',
                      hint: 'فهرست کنترل‌کننده‌ها را از میان اعضا انتخاب کنید.',
                      icon: <Lock size={16} />,
                    },
                  ].map((opt) => {
                    const active = policy === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          onSet(opt.id);
                          if (opt.id !== 'invited') setOpen(false);
                        }}
                        className={`w-full min-h-[48px] text-right px-3.5 py-2.5 rounded-xl flex items-start gap-3 border transition-colors cursor-pointer ${
                          active
                            ? 'bg-[var(--kh-accent-soft)] border-[var(--kh-border-accent)] text-[var(--kh-text-primary)]'
                            : 'bg-[var(--kh-bg-surface)] border-[var(--kh-border-subtle)] hover:bg-[var(--kh-bg-hover)] text-[var(--kh-text-secondary)]'
                        }`}
                      >
                        <span className="mt-0.5 text-[var(--kh-accent)] shrink-0">{opt.icon}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-bold text-[var(--kh-text-primary)]">
                            {opt.label}
                          </span>
                          <span className="block text-[11px] text-[var(--kh-text-muted)] mt-0.5">
                            {opt.hint}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>

                {policy === 'invited' ? (
                  <div className="mt-4 pt-3.5 border-t border-[var(--kh-border-subtle)]">
                    <p className="text-xs font-bold text-[var(--kh-text-secondary)] mb-2">
                      کنترل‌کننده‌های مجاز
                    </p>
                    <div className="max-h-56 overflow-y-auto custom-scrollbar space-y-1">
                      {session.members.map((m) => {
                        const checked = invited.has(m.username);
                        const isHost = m.username === session.hostUsername;
                        return (
                          <label
                            key={m.socketId || m.username}
                            className={`flex min-h-[44px] items-center gap-2.5 px-2.5 py-2 rounded-xl border border-transparent ${
                              isHost
                                ? 'opacity-70 cursor-not-allowed'
                                : 'hover:bg-[var(--kh-bg-hover)] cursor-pointer'
                            }`}
                          >
                            <input
                              type="checkbox"
                              disabled={isHost}
                              checked={checked || isHost}
                              onChange={(e) => {
                                const next = new Set(invited);
                                if (e.target.checked) next.add(m.username);
                                else next.delete(m.username);
                                next.add(session.hostUsername);
                                onSetInvited(Array.from(next));
                              }}
                              className="w-4 h-4 accent-[var(--kh-accent)]"
                            />
                            <span className="text-sm text-[var(--kh-text-primary)] truncate flex-1">
                              {m.displayName}
                            </span>
                            {isHost ? (
                              <span className="text-[11px] font-bold text-[var(--kh-accent)]">
                                میزبان
                              </span>
                            ) : null}
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
