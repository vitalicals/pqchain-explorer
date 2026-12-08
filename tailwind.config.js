/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        obsidian: "#070b14",
        panel: "#0d1424",
        border: "#1c2842",
        quantum: "#22d3ee",
        amberpq: "#f59e0b",
      },
    },
  },
  plugins: [],
};
