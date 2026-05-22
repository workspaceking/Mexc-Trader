import type { Config } from "tailwindcss";

export default {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: "#0b0d10",
        panel: "#13171b",
        border: "#1f262d",
        muted: "#8c969f",
        text: "#e6eaee",
        ok: "#3ecf6f",
        warn: "#ffc857",
        bad: "#ef5350",
      },
    },
  },
  plugins: [],
} satisfies Config;
