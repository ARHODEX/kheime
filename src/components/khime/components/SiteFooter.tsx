import React from 'react';
import { ExternalLink } from 'lucide-react';

export interface PublicSiteLink {
  id: string;
  label: string;
  url: string;
  placement: 'drawer' | 'footer' | 'both';
  order: number;
  openInNewTab: boolean;
}

export interface SiteFooterProps {
  links: PublicSiteLink[];
  className?: string;
}

/**
 * Semantic, SEO-friendly footer displaying admin-managed external links.
 */
export const SiteFooter: React.FC<SiteFooterProps> = ({ links, className = '' }) => {
  const footerLinks = links.filter(
    (item) => (item.placement === 'footer' || item.placement === 'both') && Boolean(item.url),
  );

  return (
    <footer
      aria-label="پیوندهای خیمه"
      className={[
        'mt-12 border-t border-white/[0.07] pt-7 pb-8 text-slate-400',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2.5">
          <img
            src="/logo.png"
            alt="خیمه"
            className="h-7 w-7 rounded-lg object-cover border border-white/10"
          />
          <span className="text-sm font-black text-white">خیمه</span>
          <span className="text-xs text-slate-500">آرشیو و پخش نواهای مذهبی</span>
        </div>

        {footerLinks.length > 0 ? (
          <nav aria-label="منوی فوتر" className="flex flex-wrap items-center gap-x-5 gap-y-2.5">
            {footerLinks.map((item) => {
              const isExternal = /^https?:\/\//i.test(item.url);
              const openNew = item.openInNewTab && isExternal;
              return (
                <a
                  key={item.id}
                  href={item.url}
                  target={openNew ? '_blank' : undefined}
                  rel={isExternal ? 'noopener noreferrer' : undefined}
                  className="inline-flex items-center gap-1 text-xs sm:text-[13px] font-medium text-slate-400 transition-colors hover:text-teal-300"
                >
                  <span>{item.label}</span>
                  {openNew ? (
                    <ExternalLink size={12} className="opacity-60" aria-hidden />
                  ) : null}
                </a>
              );
            })}
          </nav>
        ) : null}
      </div>

      <p className="mt-5 text-[11px] text-slate-500 tabular-nums">
        © {new Date().getFullYear()} خیمه — تمامی حقوق محفوظ است.
      </p>
    </footer>
  );
};
