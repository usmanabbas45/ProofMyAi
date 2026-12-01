/**
 * ProofMyAI mark: a speech bubble (an AI answer) with a check cut into it (checked against your docs).
 * One solid color from the text role; the check takes the page color so it reads as a cut-out in light and dark.
 */
export const LOGO_BUBBLE =
  "M7 2h10a5 5 0 0 1 5 5v6a5 5 0 0 1-5 5h-6.6l-4.3 3.5c-.65.53-1.6.07-1.6-.77V17.6A5 5 0 0 1 2 13V7a5 5 0 0 1 5-5z";
export const LOGO_CHECK = "M7.6 10.1l2.9 2.9 5.9-6";

export function LogoMark({ className = "logo-mark" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" width="24" height="24" aria-hidden focusable="false">
      <path d={LOGO_BUBBLE} fill="currentColor" />
      <path d={LOGO_CHECK} fill="none" stroke="var(--logo-cut, #fff)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
