import { defineTheme } from "@astryxdesign/core/theme";
import { neutralTheme } from "@astryxdesign/theme-neutral";
import { palette, white } from "./tokens/uang.palette";

const { brand } = palette;
const withAlpha = (color: string, alpha: string) => `${color}${alpha}`;

/** The color modes UANG draws: light and dark. */
export const colorModes = ["light", "dark"] as const;

export const uangTheme = defineTheme({
  name: "uang",
  extends: neutralTheme,
  // Comfortable 16px body base (xs=12px, sm=14px, base=16px, lg=18px, 2xl=24px)
  // so Tailwind text-xs/text-sm/text-base and Astryx components stay easy to read.
  typography: {
    scale: { base: 16, ratio: 1.15 },
    heading: {
      weight: "bold",
    },
  },
  tokens: {
    // High-contrast Bento shell & elevated card surfaces (light alabaster / dark obsidian)
    "--color-background-body": ["#ecefe9", "#050507"],
    "--color-background-card": ["#ffffff", "#15151a"],
    "--color-background-surface": ["#f3f5f1", "#1d1d23"],
    "--color-background-muted": ["#eef1eb", "#18181e"],
    "--color-background-popover": ["#ffffff", "#1f1f26"],
    "--color-border": ["#00000014", "#ffffff14"],
    "--color-border-emphasized": ["#00000024", "#ffffff24"],

    // Unified squircle corner geometry (~25% of control height, strictly concentric)
    "--radius-inner": "6px",
    "--radius-element": "8px",
    "--radius-container": "16px",
    "--radius-page": "24px",

    // Primary brand accent (#61a054)
    "--color-accent": [brand.light[50], brand.dark[60]],
    "--color-accent-muted": [
      withAlpha(brand.light[50], "18"),
      withAlpha(brand.dark[60], "26"),
    ],
    "--color-on-accent": [white, brand.dark[5]],
    "--color-text-accent": [brand.light[40], brand.dark[70]],
    "--color-icon-accent": [brand.light[50], brand.dark[70]],

    // Brand-aligned green semantic & badge tokens
    "--color-background-green": [brand.light[90], brand.dark[25]],
    "--color-border-green": [brand.light[80], brand.dark[60]],
    "--color-icon-green": [brand.light[30], brand.dark[75]],
    "--color-text-green": [brand.light[25], brand.dark[80]],

    // Brand-aligned green data visualization token
    "--color-data-categorical-green": [brand.light[50], brand.dark[60]],

    // Focus & selection inset rings aligned to brand green
    "--shadow-inset-hover": `inset 0px 0px 0px 2px ${withAlpha(brand.light[50], "4D")}`,
    "--shadow-inset-selected": `inset 0px 0px 0px 2px ${withAlpha(brand.light[50], "80")}`,
  },
  localTokens: {
    // Floating Bento canvas and Josjis-inspired KPI color blocks
    "--bento-canvas": ["#ffffff", "#111115"],
    "--bento-green-bg": [brand.light[50], brand.dark[60]],
    "--bento-green-fg": [white, brand.dark[5]],
    "--bento-green-muted": ["#ffffffeb", "#041a02cc"],
    "--bento-green-chip": ["#0000002e", "#0216001f"],
    "--bento-lavender-bg": ["#ebe2ff", "#c5adff"],
    "--bento-lavender-fg": ["#1a1134", "#140d28"],
    "--bento-lavender-muted": ["#3c2c66", "#2c204f"],
    "--bento-sky-bg": ["#dcf0ff", "#9cd7ff"],
    "--bento-sky-fg": ["#0b2135", "#091a2a"],
    "--bento-sky-muted": ["#274969", "#1d3d5c"],
    "--bento-peach-bg": ["#ffe3d1", "#ffa976"],
    "--bento-peach-fg": ["#2d1305", "#220e04"],
    "--bento-peach-muted": ["#69351a", "#4f250f"],
  },
  components: {
    button: {
      base: {
        borderRadius: "8px",
      },
      "size:sm": {
        borderRadius: "7px",
      },
      "size:md": {
        borderRadius: "8px",
      },
      "size:lg": {
        borderRadius: "9px",
      },
    },
    badge: {
      base: {
        borderRadius: "6px",
      },
    },
    "segmented-control": {
      base: {
        borderRadius: "10px",
      },
    },
    "selectable-card": {
      base: {
        borderRadius: "10px",
      },
    },
    banner: {
      base: {
        borderRadius: "10px",
      },
    },
    "dropdown-menu": {
      base: {
        borderRadius: "12px",
      },
    },
    popover: {
      base: {
        borderRadius: "12px",
      },
    },
    tooltip: {
      base: {
        borderRadius: "8px",
      },
    },
    "side-nav": {
      base: {
        paddingInline: "14px",
        paddingBlock: "18px",
      },
    },
    "side-nav-section": {
      base: {
        marginTop: "18px",
      },
    },
    "side-nav-item": {
      base: {
        borderRadius: "12px",
        minHeight: "42px",
        paddingInline: "12px",
        fontWeight: "600",
        "--color-text-primary": "light-dark(#3b3e3a, #d4d6de)",
        "--color-icon-primary": "light-dark(#646963, #8a8d99)",
      },
      selected: {
        backgroundColor: "var(--color-accent)",
        color: "var(--color-on-accent)",
        fontWeight: "700",
        "--color-text-primary": "var(--color-on-accent)",
        "--color-icon-primary": "var(--color-on-accent)",
        "--color-text-secondary": "var(--color-on-accent)",
        "--color-icon-secondary": "var(--color-on-accent)",
      },
    },
  },
});
