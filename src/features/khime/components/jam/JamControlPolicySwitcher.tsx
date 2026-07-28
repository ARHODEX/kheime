import React, { useState } from 'react';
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

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-10 h-10 sm:w-auto sm:h-auto sm:px-4 sm:py-2 inline-flex items-center justify-center gap-2 rounded-full sm:rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold border border-white/10 transition-colors"
        aria-label="مجوزهای پخش"
        title="Playback permissions"
      >
        {policy === 'everyone' ? <Users size={16} /> : policy === 'host' ? <Crown size={16} /> : <Lock size={16} />}
        <span className="hidden sm:inline">Controls</span>
      </button>
      {open && typeof document !== 'undefined'
        ? createPortal(
            <div
              className="fixed inset-0 z-[220] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
              onClick={() => setOpen(false)}
              role="presentation"
            >
              <div
                className="w-full max-w-sm bg-[#141414] border border-teal-500/20 rounded-2xl shadow-2xl p-5 ring-1 ring-white/5"
                onClick={(e) => e.stopPropagation()}
                role="dialog"
                aria-modal="true"
                aria-labelledby="jam-controls-title"
              >
                <div className="flex items-center justify-between mb-4">
                  <p id="jam-controls-title" className="text-[10px] uppercase tracking-[0.25em] font-black text-teal-300">
                    Who can drive playback?
                  </p>
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="w-8 h-8 rounded-full hover:bg-white/10 text-gray-300 hover:text-white flex items-center justify-center"
                    aria-label="بستن"
                  >
                    <X size={16} />
                  </button>
                </div>
                <div className="space-y-1.5">
                  {[
                    { id: 'everyone', label: 'Everyone in the room', icon: <Users size={14} /> },
                    { id: 'host', label: 'Just me (host)', icon: <Crown size={14} /> },
                    { id: 'invited', label: 'Pick people', icon: <Lock size={14} /> },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        onSet(opt.id as 'everyone' | 'host' | 'invited');
                        if (opt.id !== 'invited') setOpen(false);
                      }}
                      className={`w-full text-left px-3 py-2.5 rounded-xl text-sm flex items-center gap-2 border ${policy === opt.id ? 'bg-teal-500/10 border-teal-500/30 text-white' : 'border-transparent hover:bg-white/5 text-gray-200'}`}
                    >
                      <span className="text-teal-300">{opt.icon}</span> {opt.label}
                    </button>
                  ))}
                </div>
                {policy === 'invited' ? (
                  <div className="mt-4 pt-3 border-t border-white/5">
                    <p className="text-[10px] uppercase tracking-widest font-black text-gray-400 mb-2">Co-controllers</p>
                    <div className="max-h-56 overflow-y-auto custom-scrollbar space-y-1">
                      {session.members.map((m) => {
                        const checked = invited.has(m.username);
                        const isHost = m.username === session.hostUsername;
                        return (
                          <label
                            key={m.socketId || m.username}
                            className={`flex items-center gap-2 px-2 py-2 rounded-lg ${isHost ? 'opacity-60 cursor-not-allowed' : 'hover:bg-white/5 cursor-pointer'}`}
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
                              className="accent-teal-500"
                            />
                            <span className="text-sm text-gray-100">{m.displayName}</span>
                            {isHost ? <span className="ml-auto text-[10px] uppercase tracking-wider font-black text-teal-300">Host</span> : null}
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
