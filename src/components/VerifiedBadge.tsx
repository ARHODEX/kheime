import React from 'react';
import { BadgeCheck } from 'lucide-react';

type Props = {
  className?: string;
  size?: number;
  title?: string;
};

/** تأیید هویت آرتیست یا ادمین */
export function VerifiedBadge({ className = '', size = 14, title = 'حساب تأییدشده' }: Props) {
  return (
    <BadgeCheck
      size={size}
      className={`inline-block shrink-0 text-blue-500 ${className}`}
      aria-label={title}
    />
  );
}
