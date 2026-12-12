import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const tracking = vi.hoisted(() => ({
  accept: vi.fn(),
  decline: vi.fn(),
  withdraw: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  record: vi.fn(),
  prepareContactDemo: vi.fn(),
  subscribe: vi.fn(() => () => {}),
  getSnapshot: vi.fn(() => ({ consent: 'undecided', status: 'needs-consent', error: null })),
}));

vi.mock('./trackingConfig.js', () => ({
  trackingConfig: { enabled: true, mode: 'cookie', siteKey: 'public-demo-site-key', formId: 'demo-contact', assetId: 'demo-brochure' },
}));
vi.mock('./trackingClient.js', () => ({ trackingClient: tracking }));

import { DemoBrochurePage, DemoContactPage, DemoHomePage, DemoPricingPage, DemoProductPage, DemoSiteLayout } from './DemoSite.jsx';

function renderDemo(path = '/demo', state = null) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: path, state }]}>
      <Routes>
        <Route element={<DemoSiteLayout />}>
          <Route path="/demo" element={<DemoHomePage />} />
          <Route path="/demo/product" element={<DemoProductPage />} />
          <Route path="/demo/pricing" element={<DemoPricingPage />} />
          <Route path="/demo/brochure" element={<DemoBrochurePage />} />
          <Route path="/demo/contact" element={<DemoContactPage />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe('demo website consent and interactions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tracking.record.mockResolvedValue(false);
  });

  it('shows the five demo pages and does not infer consent from navigation or brochure interaction', () => {
    renderDemo();
    expect(screen.getByRole('heading', { name: 'Allow this Website Demo session?' })).toBeTruthy();
    for (const page of ['Home', 'Products', 'Pricing', 'Brochure', 'Contact']) expect(screen.getByRole('link', { name: page })).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Brochure' }));
    const brochure = screen.getByRole('link', { name: 'Download brochure' });
    brochure.addEventListener('click', (event) => event.preventDefault(), { once: true });
    fireEvent.click(brochure);
    expect(tracking.record).toHaveBeenCalledWith('brochure_download', '/demo/brochure', { assetId: 'demo-brochure' });
    expect(tracking.accept).not.toHaveBeenCalled();
  });

  it('offers accept and decline actions with accessible controls', () => {
    renderDemo();
    fireEvent.click(screen.getByRole('button', { name: 'Accept and start' }));
    expect(tracking.accept).toHaveBeenCalledWith('/demo', undefined);
  });

  it('handles decline and stops the tracking lifecycle when the demo surface unmounts', () => {
    const view = renderDemo();
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    expect(tracking.decline).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(tracking.stop).toHaveBeenCalled();
  });

  it('does not let tracking failure block the local demo contact form', () => {
    renderDemo('/demo/contact', { contactId: 'contact-1', contactName: 'Ari Chen', companyName: 'Northstar Labs' });
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Demo User' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'demo@example.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit demo form' }));
    expect(screen.getByRole('status').textContent).toContain('submitted locally');
    expect(tracking.record).toHaveBeenCalledWith('contact_form_submission', '/demo/contact', { formId: 'demo-contact' });
    expect(screen.getByText(/not evidence of the real contact’s activity/)).toBeTruthy();
  });

  it('starts with explicit consent and sends only the selected Contact ID to demo bootstrap', () => {
    renderDemo('/demo', { contactId: 'contact-1', contactName: 'Ari Chen', companyName: 'Northstar Labs' });
    expect(screen.getByText(/You selected Ari Chen/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Accept and start' }));
    expect(tracking.accept).toHaveBeenCalledWith('/demo', 'contact-1');
  });

  it('does not prevent the brochure download interaction when tracking is unavailable', () => {
    renderDemo('/demo/brochure');
    const link = screen.getByRole('link', { name: 'Download brochure' });
    expect(link.getAttribute('download')).toBe('marketpulse-demo-brochure.txt');
    expect(link.getAttribute('href')).toContain('data:text/plain');
    link.addEventListener('click', (event) => event.preventDefault(), { once: true });
    fireEvent.click(link);
    expect(tracking.record).toHaveBeenCalledWith('brochure_download', '/demo/brochure', { assetId: 'demo-brochure' });
  });
});
