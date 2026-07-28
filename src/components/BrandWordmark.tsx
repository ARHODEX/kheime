import { BRAND_DISPLAY_NAME } from '../lib/brand';

type Props = {
  className?: string;
  as?: 'h1' | 'h2' | 'span' | 'p';
};

/** Stylized «خِیـمـه» wordmark — use in headers, splash, auth. */
export function BrandWordmark({ className = '', as: Tag = 'span' }: Props) {
  return (
    <Tag className={`font-black leading-none text-white ${className}`} dir="rtl" lang="fa">
      {BRAND_DISPLAY_NAME}
    </Tag>
  );
}
