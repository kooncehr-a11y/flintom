import { ACCENT, BRAND, LOCKUP, MARK_DOTS, MARK_DOTS_SMALL, WORDMARK } from "@/lib/brand";
// Small stroke icons, drawn inline so they inherit text color.
type P = { size?: number };
const base = (size = 20) => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
});

/** The Flintom refill ring. One source (lib/brand.ts): under 33px it switches to the lighter ring. */
export const Logo = ({ size = 28, tone = "dark" }: P & { tone?: "dark" | "light" }) => {
  const small = size <= 32;
  const dots = small ? MARK_DOTS_SMALL : MARK_DOTS;
  const acc = small ? ACCENT.small : ACCENT.full;
  const fill = tone === "dark" ? BRAND.navy : "#fff";
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      {dots.map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={r} fill={fill} />)}
      <circle cx={acc[0]} cy={acc[1]} r={acc[2]} fill={tone === "dark" ? BRAND.accent : BRAND.accentOnDark} />
    </svg>
  );
};
/** Mark + FLINTOM wordmark, outlined so it looks identical everywhere. `height` is the mark's height. */
export const Wordmark = ({ height = 28, tone = "dark", label = "Flintom" }: { height?: number; tone?: "dark" | "light"; label?: string }) => {
  const fill = tone === "dark" ? BRAND.navy : "#fff";
  const textH = height / LOCKUP.mark;
  const textW = (WORDMARK.width / WORDMARK.height) * textH;
  return (
    <span role="img" aria-label={label} style={{ display: "inline-flex", alignItems: "center", gap: textH * LOCKUP.gap }}>
      <Logo size={height} tone={tone} />
      <svg width={textW} height={textH} viewBox={`0 0 ${WORDMARK.width} ${WORDMARK.height}`} aria-hidden="true"><path d={WORDMARK.d} fill={fill} /></svg>
    </span>
  );
};
export const CameraIcon = ({ size }: P) => (
  <svg {...base(size)}><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z" /><circle cx="12" cy="13" r="3.5" /></svg>
);
export const InboxIcon = ({ size }: P) => (
  <svg {...base(size)}><path d="M4 13h4l1.5 3h5L16 13h4" /><path d="M5.5 5h13L20 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6l1.5-8Z" /></svg>
);
export const CartIcon = ({ size }: P) => (
  <svg {...base(size)}><circle cx="9" cy="20" r="1.4" /><circle cx="18" cy="20" r="1.4" /><path d="M3 4h2l2.4 11.2a1 1 0 0 0 1 .8h9.2a1 1 0 0 0 1-.8L20 8H6.2" /></svg>
);
export const ShelfIcon = ({ size }: P) => (
  <svg {...base(size)}><path d="M4 20h16M4 12h16M6 12V6h3v6M11 12V4h3v8M16 20v-5h3v5M6 20v-5h3v5" /></svg>
);
export const PencilIcon = ({ size }: P) => (
  <svg {...base(size)}><path d="M4 20h4L19 9l-4-4L4 16v4Z" /><path d="m13.5 6.5 4 4" /></svg>
);
export const XIcon = ({ size }: P) => (
  <svg {...base(size)}><path d="M6 6l12 12M18 6 6 18" /></svg>
);
export const SearchIcon = ({ size }: P) => (
  <svg {...base(size)}><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4-4" /></svg>
);
export const DownloadIcon = ({ size }: P) => (
  <svg {...base(size)}><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg>
);
export const SparkIcon = ({ size }: P) => (
  <svg {...base(size)}><path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18" /></svg>
);
export const GearIcon = ({ size }: P) => (
  <svg {...base(size)}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" /></svg>
);
export const ChartIcon = ({ size }: P) => (
  <svg {...base(size)}><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg>
);
export const HomeIcon = ({ size }: P) => (
  <svg {...base(size)}><path d="M3 11 12 4l9 7M5 10v10h5v-6h4v6h5V10" /></svg>
);
export const ListIcon = ({ size }: P) => (
  <svg {...base(size)}><path d="M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01" /></svg>
);
export const PlusIcon = ({ size }: P) => (
  <svg {...base(size)}><path d="M12 5v14M5 12h14" /></svg>
);
export const TruckIcon = ({ size }: P) => (
  <svg {...base(size)}><path d="M3 6h11v10H3zM14 10h4l3 3v3h-7M7 19a2 2 0 1 0 0-.01M17 19a2 2 0 1 0 0-.01" /></svg>
);
export const AlertIcon = ({ size }: P) => (
  <svg {...base(size)}><path d="M12 9v4M12 17h.01M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /></svg>
);
export const BoxIcon = ({ size }: P) => (
  <svg {...base(size)}><path d="M21 8 12 3 3 8v8l9 5 9-5zM3 8l9 5 9-5M12 13v8" /></svg>
);
export const ShelfSmIcon = ({ size }: P) => (
  <svg {...base(size)}><path d="M4 4v16M20 4v16M4 10h16M4 16h16" /></svg>
);
export const CheckIcon = ({ size }: P) => (
  <svg {...base(size)}><path d="m5 12 5 5L20 7" /></svg>
);
