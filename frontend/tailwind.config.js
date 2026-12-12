/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        navy: {
          950: '#161032',
          900: '#1E1B4B',
          800: '#312E81',
          700: '#4338CA',
        },
        electric: {
          50: '#F5F3FF',
          100: '#EDE9FE',
          200: '#DDD6FE',
          500: '#8B5CF6',
          600: '#6D28D9',
          700: '#5B21B6',
        },
        fresh: {
          50: '#ECFDF5',
          100: '#D1FAE5',
          500: '#10B981',
          600: '#059669',
        },
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        soft: '0 2px 14px -2px rgba(109, 40, 217, 0.08), 0 1px 4px -1px rgba(30, 27, 75, 0.04)',
        card: '0 10px 32px -6px rgba(109, 40, 217, 0.14)',
      },
    },
  },
  plugins: [],
};
