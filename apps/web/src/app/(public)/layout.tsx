import { Instrument_Serif } from "next/font/google";

// The serif for the big landing headings. Self-hosted at build time like the other fonts, and
// loaded here, not in the root layout, so the signed-in screens never download it. One weight,
// roman and italic: two small files. It is used at 32px and up only.
const editorial = Instrument_Serif({
  subsets: ["latin"],
  weight: "400",
  style: ["normal", "italic"],
  display: "swap",
  variable: "--font-editorial-face",
});

/**
 * The landing page is open to everyone, signed in or not, and draws its own top bar and footer.
 * (Login and signup have their own group, `(auth)`, with the guest-only guard.)
 */
export default function PublicGroupLayout({ children }: { children: React.ReactNode }) {
  return <div className={editorial.variable}>{children}</div>;
}
