import React from 'react';
import { Loader2 } from 'lucide-react';
import type { PublicTrustDoc } from '../../types';

export function TrustPageBody({
  loading,
  err,
  doc,
}: {
  loading: boolean;
  err: string | null;
  doc: PublicTrustDoc | null;
}) {
  if (loading) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="w-10 h-10 text-teal-400 animate-spin" aria-label="در حال بارگذاری" />
      </div>
    );
  }
  if (err) {
    return <p className="text-center text-red-400 text-sm py-10">{err}</p>;
  }
  const title = doc?.title || 'Privacy & trust';
  const sections = Array.isArray(doc?.sections) ? doc!.sections! : [];
  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-2xl sm:text-4xl font-black tracking-tight text-white">{title}</h1>
        {doc?.updatedAt ? (
          <p className="text-[10px] sm:text-xs text-gray-500 mt-2 font-mono uppercase tracking-wider">
            Last updated {new Date(doc.updatedAt).toLocaleString()}
          </p>
        ) : null}
      </header>
      <div className="space-y-6">
        {sections.map((s, i) => (
          <section key={`${s.title}-${i}`} className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:p-6">
            <h2 className="text-lg font-black text-teal-300 mb-2">{s.title}</h2>
            <div className="text-sm sm:text-base text-gray-300 leading-relaxed whitespace-pre-wrap">{s.body}</div>
          </section>
        ))}
      </div>
    </div>
  );
}
