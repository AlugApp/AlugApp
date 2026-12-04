/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./src/**/*.{js,jsx,ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // Azul da marca: a escala "blue" inteira segue o azul da logo (#004AAD = 700),
        // para que todos os bg-/text-/border-blue-* do app usem a cor do AlugApp.
        blue: {
          50: '#EBF2FB',
          100: '#D3E2F6',
          200: '#A8C5EC',
          300: '#74A1DE',
          400: '#3F7BCD',
          500: '#1360C0',
          600: '#0052BD',
          700: '#004AAD',
          800: '#003C8E',
          900: '#002F70',
          950: '#001D45',
        },
      },
    },
  },
  plugins: [],
}
