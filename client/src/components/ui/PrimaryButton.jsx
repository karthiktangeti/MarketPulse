export function PrimaryButton({ children, className = '', disabled = false, type = 'button', ...props }) {
  return <button className={`primary-button ${className}`} type={type} disabled={disabled} {...props}>{children}</button>;
}
