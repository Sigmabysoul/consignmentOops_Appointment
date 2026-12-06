/**
 * Theme: a Delhivery One–style operations panel. Dark ink sidebar, white surfaces with soft grey
 * borders, black primary actions and a red accent for "active" and attention states.
 *
 * `violet` and `indigo` are deliberately remapped to the ink (slate-navy) scale, so every older
 * accent in the app (text-violet-700, ring-indigo-500 …) follows the new theme without touching
 * each component. Use `brand` for the red accent and `ink` for neutrals in new code.
 */
const ink = {
  50: '#f4f5f8',
  100: '#e9ebf1',
  200: '#d3d7e2',
  300: '#b1b8cb',
  400: '#8791ad',
  500: '#64739b',
  600: '#4d5a7c',
  700: '#3e4865',
  800: '#343c51',
  900: '#262b3a',
  950: '#1f222e',
};

/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/lib/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Noto Sans"', 'Inter', 'ui-sans-serif', 'system-ui', '-apple-system', '"Segoe UI"', 'Roboto', 'Arial', 'sans-serif'],
      },
      colors: {
        ink,
        violet: ink,
        indigo: ink,
        brand: {
          50: '#fef2f3',
          100: '#fde8eb',
          200: '#fbc9d0',
          300: '#f69aa7',
          400: '#f05a71',
          500: '#ed1b36',
          600: '#d0122b',
          700: '#ad0f24',
          800: '#8f1222',
          900: '#771423',
        },
        surface: {
          page: '#f5f6f8',
          line: '#e6e6e6',
          head: '#f5f5f7',
        },
      },
      boxShadow: {
        card: '0 1px 2px rgba(16, 24, 40, 0.04)',
        pop: '0 12px 32px -8px rgba(16, 24, 40, 0.18)',
      },
    },
  },
  plugins: [],
};
