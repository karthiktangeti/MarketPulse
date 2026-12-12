import { Link } from 'react-router-dom';

export function NotFoundPage() {
  return <main className="not-found"><span className="brand-mark">M</span><p className="eyebrow">404 · PAGE NOT FOUND</p><h1>This page isn’t in your workspace.</h1><p className="muted">The link may be outdated, or the page may have moved.</p><Link className="primary-button" to="/dashboard">Return to dashboard <span aria-hidden="true">→</span></Link></main>;
}
