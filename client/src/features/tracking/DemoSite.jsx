import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { trackingClient } from './trackingClient.js';
import { trackingConfig } from './trackingConfig.js';
import './demoSite.css';

function ConsentPanel() {
  const [snapshot, setSnapshot] = useState(trackingClient.getSnapshot());
  const location = useLocation();
  const contactId = location.state?.contactId;
  const contactName = location.state?.contactName;

  useEffect(() => trackingClient.subscribe(setSnapshot), []);
  useEffect(() => {
    void trackingClient.start(location.pathname, contactId);
    return () => trackingClient.stop();
  }, [location.pathname, contactId]);

  if (!trackingConfig.enabled) {
    return <aside className="demo-consent demo-consent-disabled" role="status">Activity tracking is disabled for this demo.</aside>;
  }

  if (snapshot.consent === 'accepted') {
    return (
      <aside className="demo-consent demo-consent-active" aria-live="polite">
        <p>Simulation tracking is on{contactName ? ` for ${contactName}` : ''}. These events are simulated and are not proof that the selected contact performed them. Form contents are never included in activity events.</p>
        {snapshot.status === 'error' && <p className="demo-tracking-error" role="status">{snapshot.error}</p>}
        {snapshot.status === 'error' && <button type="button" className="demo-consent-link" onClick={() => void trackingClient.start(location.pathname, contactId)}>Retry tracking</button>}
        <button type="button" className="demo-consent-link" onClick={() => void trackingClient.withdraw()}>Withdraw consent</button>
      </aside>
    );
  }

  return (
    <aside className="demo-consent" aria-labelledby="demo-consent-title">
      <div>
        <h2 id="demo-consent-title">Allow this Website Demo session?</h2>
        <p>{contactName ? `You selected ${contactName}. ` : ''}If you accept, simulated page visits, brochure downloads, and demo form submissions will be recorded against the associated Company in MarketPulse. This is a demonstration session, not evidence of the real contact’s activity. Contact email, form values, and personal information are not included in tracking events.</p>
        {snapshot.status === 'error' && <p className="demo-tracking-error" role="status">Tracking could not start. The demo remains available.</p>}
      </div>
      <div className="demo-consent-actions">
        <button type="button" className="demo-accept" onClick={() => void trackingClient.accept(location.pathname, contactId)}>Accept and start</button>
        <button type="button" className="demo-decline" onClick={() => void trackingClient.decline()}>Decline</button>
      </div>
    </aside>
  );
}

function demoLinkState(location) {
  return location.state?.contactId ? location.state : null;
}

export function DemoSiteLayout() {
  const location = useLocation();
  const state = demoLinkState(location);
  return (
    <main className="demo-shell">
      <header className="demo-header">
        <Link to="/demo" state={state} className="demo-brand">MarketPulse <span>DEMO</span></Link>
        <nav aria-label="Demo site navigation">
          <Link to="/demo" state={state}>Home</Link>
          <Link to="/demo/product" state={state}>Products</Link>
          <Link to="/demo/pricing" state={state}>Pricing</Link>
          <Link to="/demo/brochure" state={state}>Brochure</Link>
          <Link to="/demo/contact" state={state}>Contact</Link>
        </nav>
      </header>
      <ConsentPanel />
      <Outlet />
      <footer className="demo-footer">MarketPulse product demonstration</footer>
    </main>
  );
}

export function DemoHomePage() {
  const location = useLocation();
  const state = demoLinkState(location);
  return (
    <section className="demo-content">
      <div className="demo-hero">
        <p className="demo-eyebrow">A clearer view of your pipeline</p>
        <h1>Bring your sales work into focus.</h1>
        <p>Explore a simulated B2B product website. With consent, your demo navigation contributes activity to the selected Company’s MarketPulse intent score.</p>
        <Link className="demo-primary-link" to="/demo/product" state={state}>Explore the product</Link>
      </div>
      <div className="demo-feature-grid">
        <article className="demo-card"><p className="demo-eyebrow">PRODUCTS</p><h2>One workspace for account context</h2><p>Keep company details, relationships, and sales follow-up in view.</p><Link className="demo-inline-link" to="/demo/product" state={state}>Explore products →</Link></article>
        <article className="demo-card"><p className="demo-eyebrow">PRICING</p><h2>Plans for growing teams</h2><p>Find a practical way to organize your sales work as your team grows.</p><Link className="demo-inline-link" to="/demo/pricing" state={state}>View pricing →</Link></article>
      </div>
      <div className="demo-card demo-download"><div><h2>Product brochure</h2><p>Download a short overview of this simulated product.</p></div><Link className="demo-secondary-link" to="/demo/brochure" state={state}>View brochure</Link></div>
      <div className="demo-card demo-download"><div><h2>Talk with our team</h2><p>Visit the local demo contact form. Nothing is submitted to a real business.</p></div><Link className="demo-secondary-link" to="/demo/contact" state={state}>Contact us</Link></div>
    </section>
  );
}

export function DemoProductPage() {
  return <section className="demo-content demo-interior-page"><p className="demo-eyebrow">PRODUCTS</p><h1>One workspace for account context.</h1><p>Review companies, contacts, and leads in a connected sales workspace.</p><div className="demo-feature-grid"><article className="demo-card"><h2>Account clarity</h2><p>Keep company details and relationship context easy to find.</p></article><article className="demo-card"><h2>Focused follow-up</h2><p>Give every opportunity a clear next step for your team.</p></article></div></section>;
}

export function DemoPricingPage() {
  return <section className="demo-content demo-interior-page"><p className="demo-eyebrow">PRICING</p><h1>Plans for growing teams.</h1><p>Choose a workspace that can grow with your sales process.</p><div className="demo-card demo-plan-card"><h2>Team plan</h2><p>Explore a guided MarketPulse experience with your team.</p><strong>Flexible for your team</strong></div></section>;
}

export function DemoBrochurePage() {
  const location = useLocation();
  return <section className="demo-content demo-interior-page"><p className="demo-eyebrow">BROCHURE</p><h1>A concise overview of MarketPulse.</h1><p>Take a sample product overview with you. This demonstration download is generated locally.</p><article className="demo-card demo-brochure-card"><div><h2>MarketPulse product overview</h2><p>Company context, contact relationships, and sales follow-up in one workspace.</p></div><a className="demo-primary-link" href={`data:text/plain;charset=utf-8,${encodeURIComponent('MarketPulse demo brochure')}`} download="marketpulse-demo-brochure.txt" onClick={() => { void trackingClient.record('brochure_download', location.pathname, { assetId: trackingConfig.assetId }); }}>Download brochure</a></article></section>;
}

export function DemoContactPage() {
  const [submitted, setSubmitted] = useState(false);
  const location = useLocation();
  return <section className="demo-content demo-interior-page demo-contact-page"><p className="demo-eyebrow">CONTACT</p><h1>Let’s talk about your sales workflow.</h1><p>This sample form is handled locally. Form values are not sent to a server or included in activity tracking.</p><section className="demo-card demo-contact"><div><h2>Request a demonstration</h2><p>Complete this fictional form to demonstrate a contact-form interaction.</p></div>
    {submitted ? <p className="demo-success" role="status">Thanks. This demo form was submitted locally.</p> : <form onSubmit={(event) => { event.preventDefault(); setSubmitted(true); void trackingClient.record('contact_form_submission', location.pathname, { formId: trackingConfig.formId }); }}>
      <label>Name<input name="name" autoComplete="name" required /></label><label>Email<input name="email" type="email" autoComplete="email" required /></label><label>What would you like to explore?<textarea name="message" rows="3" /></label><button className="demo-primary-link" type="submit">Submit demo form</button>
    </form>}
  </section></section>;
}
