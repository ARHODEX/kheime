// Centralized brand strings. Update once here to rebrand the app everywhere
// it's read at runtime (UI copy, generated playlist names, share titles, etc.).
//
// Note: displayName uses stylized Persian (کشیده) for UI; plain `name` for alt text and shares.
export const BRAND = {
    /** Plain name — alt text, shares, notifications */
    name: 'خیمه',
    /** Stylized wordmark shown in UI and browser tab */
    displayName: 'خِیـمـه',
    tagline: 'نوحه و مناجات',
} as const;

export const BRAND_NAME = BRAND.name;
export const BRAND_DISPLAY_NAME = BRAND.displayName;
export const BRAND_PAGE_TITLE = BRAND.displayName;

/** App logo — assets/Khime.png served from /public with cache-bust on deploy. */
const LOGO_CACHE_V = import.meta.env.VITE_APP_VERSION || '1';
export const APP_LOGO_URL = `/khime.png?v=${LOGO_CACHE_V}`;

export function applyBrandDocumentTitle(): void {
    if (typeof document !== 'undefined') {
        document.title = BRAND_PAGE_TITLE;
    }
}

// Convenience: brand-prefixed names used in generated content.
export const brandedName = (suffix: string) => `${BRAND.name}-${suffix}`;

// Support / contact handles surfaced in the Support section of the app.
const baleId = import.meta.env.VITE_SUPPORT_BALE_ID || 'khime';
const telegramId = import.meta.env.VITE_SUPPORT_TELEGRAM_ID || 'mahanmntz';
const githubId = import.meta.env.VITE_SUPPORT_GITHUB_ID || 'mahanmntz';

const cleanId = (id: string) => id.startsWith('@') ? id.slice(1) : id;

export const SUPPORT = {
    bale: baleId.startsWith('@') ? baleId : `@${baleId}`,
    bale_url: `https://ble.ir/${cleanId(baleId)}`,
    telegram: telegramId.startsWith('@') ? telegramId : `@${telegramId}`,
    telegram_url: `https://t.me/${cleanId(telegramId)}`,
    github: cleanId(githubId),
    github_url: `https://github.com/mahanmntz`, // Keep fallback if githubId doesn't match custom domain
} as const;

// Ensure github_url points to correct user profile URL
(SUPPORT as any).github_url = `https://github.com/${cleanId(githubId)}`;

