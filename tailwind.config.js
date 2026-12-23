/** @type {import('tailwindcss').Config} */
// Theme shared with the SubLime Captions website.
module.exports = {
  // Set in vite.editor.config.ts.
  content: [],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        slate: {
          850: '#1e293b',
          900: '#0f172a',
          950: '#020617',
        },
        primary: {
          50: '#f0fdf4',
          100: '#dcfce7',
          200: '#bbf7d0',
          300: '#86efac',
          400: '#4ade80',
          500: '#32CD32',
          600: '#28a428',
          700: '#1e7b1e',
          800: '#145c14',
          900: '#064e06',
          1000: '#043604',
        },
      },
      fontFamily: {
        // The self-hosted variable font registers as "Inter Variable" (see editor/main.tsx).
        sans: ['Inter Variable', 'Inter', 'sans-serif'],
      },
      keyframes: {
        'enter-slide-up': {
          '0%': { transform: 'translateY(60px)' },
          '100%': { transform: 'translateY(0.5rem)' },
        },
        'exit-slide-down': {
          '0%': { transform: 'translateY(0.5rem)' },
          '100%': { transform: 'translateY(60px)' },
        },
        'pulse-button': {
          '0%, 100%': { color: 'rgb(100 116 139)', boxShadow: 'none' },
          '50%': {
            color: '#32CD32',
            boxShadow: '0 4px 6px -1px rgba(50, 205, 50, 0.25), 0 2px 4px -2px rgba(50, 205, 50, 0.15)',
          },
        },
      },
      animation: {
        'enter-slide-up': 'enter-slide-up 1s ease-out both',
        'exit-slide-down': 'exit-slide-down 0.4s ease-in both',
        'pulse-button': 'pulse-button 2s ease-in-out infinite',
      },
    },
  },
};
