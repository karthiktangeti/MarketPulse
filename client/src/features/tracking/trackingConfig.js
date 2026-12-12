const SITE_KEY_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
const PUBLIC_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;

export function readTrackingConfig(env = import.meta.env) {
  const enabled = env.VITE_TRACKING_ENABLED === 'true';
  if (!enabled) return Object.freeze({ enabled: false, mode: null, siteKey: null, formId: null, assetId: null });

  const mode = env.VITE_TRACKING_TOKEN_MODE;
  const siteKey = env.VITE_TRACKING_SITE_KEY;
  const formId = env.VITE_TRACKING_FORM_ID;
  const assetId = env.VITE_TRACKING_ASSET_ID || 'marketpulse-demo-brochure';
  if (!['cookie', 'localStorage'].includes(mode)
    || !SITE_KEY_PATTERN.test(siteKey || '')
    || !PUBLIC_ID_PATTERN.test(formId || '')
    || !PUBLIC_ID_PATTERN.test(assetId)) {
    return Object.freeze({ enabled: false, mode: null, siteKey: null, formId: null, assetId: null, invalid: true });
  }

  return Object.freeze({ enabled: true, mode, siteKey, formId, assetId });
}

export const trackingConfig = readTrackingConfig();
