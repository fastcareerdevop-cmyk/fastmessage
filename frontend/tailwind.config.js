/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      // The app's main colour is written as "indigo" everywhere; here it is the red of the FAST logo.
      colors: {
        indigo: {
          50: '#fef2f3', 100: '#fde3e5', 200: '#fbccd0', 300: '#f6a5ac', 400: '#ee727d', 500: '#e5505c',
          600: '#dd3743', 700: '#b92733', 800: '#99232d', 900: '#80222b', 950: '#460d13',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
