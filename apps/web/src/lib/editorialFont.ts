import { Instrument_Serif } from "next/font/google";

// The serif for the big landing headings and the login heading. Self-hosted at build time like
// the other fonts. It is imported only by the landing and auth layouts, so the signed-in screens
// never download it. One weight, roman and italic: two small files. Used at 32px and up only.
export const editorial = Instrument_Serif({
  subsets: ["latin"],
  weight: "400",
  style: ["normal", "italic"],
  display: "swap",
  variable: "--font-editorial-face",
});
