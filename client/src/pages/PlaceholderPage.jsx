export function PlaceholderPage({ title, description }) {
  return (
    <section className="page-content">
      <div className="page-heading"><div><p className="eyebrow">WORKSPACE</p><h1>{title}</h1><p className="muted">{description}</p></div></div>
      <div className="placeholder-card"><div className="placeholder-icon">✦</div><h2>{title} workspace</h2><p>This area is part of the MarketPulse application foundation. Its workflows will be introduced in a later phase.</p><span className="status-pill">Foundation ready</span></div>
    </section>
  );
}
