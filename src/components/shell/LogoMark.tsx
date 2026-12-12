/** The app's logo (same drawing as src/app/icon.svg, the browser-tab icon): a parcel, ticked off. */
export function LogoMark({ className = "h-9 w-9" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} role="img" aria-label="Logistics WorkHub">
      <defs>
        <linearGradient id="lw-logo-bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f43f5e" />
          <stop offset="1" stopColor="#be0f2a" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="14" fill="url(#lw-logo-bg)" />
      <path d="M32 6 56 18.5 32 31 8 18.5Z" fill="#ffc9d1" />
      <path d="M8 18.5 32 31v27L8 45.5Z" fill="#ffffff" />
      <path d="M56 18.5 32 31v27l24-12.5Z" fill="#ffe3e7" />
      <path d="M13.5 38.5l6.5 6.5 10.5-14" fill="none" stroke="#be0f2a" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
