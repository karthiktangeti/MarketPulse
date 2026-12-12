import { Link } from 'react-router-dom';

export function Brand({ to = '/dashboard', className = '' }) {
  return <Link className={`brand ${className}`} to={to} aria-label="MarketPulse"><span className="brand-mark">M</span><span>MarketPulse</span></Link>;
}
