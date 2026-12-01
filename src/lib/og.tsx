import { ImageResponse } from "next/og";
import { LOGO_BUBBLE, LOGO_CHECK } from "@/components/logo";

/** 1200x630 share image with the page's own title (LinkedIn, WhatsApp, X, Slack previews). */
export const OG_SIZE = { width: 1200, height: 630 };

export function ogImage({ kicker, title, footer }: { kicker: string; title: string; footer: string }) {
  const size = title.length > 70 ? 54 : title.length > 45 ? 62 : 72;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "64px 72px", background: "#f5f7fa", color: "#0f1729", fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <svg width="52" height="52" viewBox="0 0 24 24"><path d={LOGO_BUBBLE} fill="#111827" /><path d={LOGO_CHECK} fill="none" stroke="#f5f7fa" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <div style={{ fontSize: 34, fontWeight: 700, color: "#111827" }}>ProofMyAI</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
          <div style={{ display: "flex", fontSize: 26, fontWeight: 400, color: "#0e7490" }}>{kicker}</div>
          <div style={{ display: "flex", fontSize: size, fontWeight: 700, lineHeight: 1.12, letterSpacing: -1, color: "#111827" }}>{title}</div>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 26, color: "#4b5565" }}>
          <div style={{ display: "flex" }}>{footer}</div>
          <div style={{ display: "flex", padding: "12px 24px", borderRadius: 10, background: "#111827", color: "#fff", fontWeight: 700 }}>proofmyai.com</div>
        </div>
      </div>
    ),
    OG_SIZE,
  );
}
