import mascotUrl from "@/assets/kaliza-mascot.webp";
import creativeUrl from "@/assets/kaliza-coffee.webp";
// Bundled files (not Lovable CDN paths) so images also load on Netlify and other hosts.
export { mascotUrl, creativeUrl };
export function Brand() {
  return (
    <div className="brand">
      <svg className="brand-symbol" viewBox="0 0 30 32" fill="none" aria-hidden="true">
        <path
          d="M5 27V5M6 19L21 5M7 17l16 10"
          stroke="currentColor"
          strokeWidth="5"
          strokeLinecap="round"
        />
        <path d="M17 3c9-1 10 4 6 9-5 1-8-3-6-9Z" fill="currentColor" />
      </svg>
      <span>
        kaliza<span className="text-primary">.</span>
      </span>
    </div>
  );
}
export function Mascot({ className = "" }: { className?: string }) {
  return (
    <img className={`mascot ${className}`} src={mascotUrl} alt="Kaliza business intelligence assistant" />
  );
}
