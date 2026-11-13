/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        bg: '#000000',
        brand: {
          dark: '#0e0f14',
          card: '#15171e',
          border: 'rgba(255, 255, 255, 0.08)',
          subtle: '#222530',
        },
        trade: {
          green: '#00c087',
          red: '#f6465d',
          greenBg: 'rgba(0, 192, 135, 0.12)',
          redBg: 'rgba(246, 70, 93, 0.12)',
        },
      },
      fontFamily: {
        sans: ['Inter', 'Segoe UI', 'system-ui', 'sans-serif'],
        display: ['"BubbledotICG-FinePos"', '"Geist Pixel Circle"', 'monospace'],
      },
      boxShadow: {
        'nav-shadow': '0 4px 14px rgba(0, 0, 0, 0.16)',
        'cta-glow': '0 0 0 1px rgba(255,255,255,0.15), 0 0 22px rgba(255,255,255,0.32), 0 0 44px rgba(255,255,255,0.12)',
      },
    },
  },
  plugins: [],
};
