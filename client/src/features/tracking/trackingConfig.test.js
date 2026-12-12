import { describe, expect, it } from 'vitest';
import { readTrackingConfig } from './trackingConfig.js';

const siteKey = 'public-site-key-1234567890';

describe('tracking public configuration', () => {
  it('keeps tracking disabled unless explicitly enabled', () => {
    expect(readTrackingConfig({})).toMatchObject({ enabled: false, mode: null });
    expect(readTrackingConfig({ VITE_TRACKING_ENABLED: 'false', VITE_TRACKING_TOKEN_MODE: 'localStorage' })).toMatchObject({ enabled: false });
  });

  it('requires an explicit transport mode and configured site and form identifiers', () => {
    const base = { VITE_TRACKING_ENABLED: 'true', VITE_TRACKING_SITE_KEY: siteKey, VITE_TRACKING_FORM_ID: 'demo-contact' };
    expect(readTrackingConfig(base)).toMatchObject({ enabled: false, invalid: true });
    expect(readTrackingConfig({ ...base, VITE_TRACKING_TOKEN_MODE: 'cookie' })).toMatchObject({
      enabled: true, mode: 'cookie', siteKey, formId: 'demo-contact', assetId: 'marketpulse-demo-brochure',
    });
  });
});
