/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./app/**/*.{js,jsx,ts,tsx}', './src/**/*.{js,jsx,ts,tsx}'],
  presets: [require('nativewind/preset')],
  // 'class' et pas 'media' : sur le web, NativeWind plantait ("Cannot manually set color scheme, as dark
  // mode is type 'media'") dès que le navigateur posait une classe de thème. Aucune classe dark: n'est
  // utilisée dans l'appli, donc aucun changement visuel.
  darkMode: 'class',
  theme: {
    extend: {},
  },
  plugins: [],
};
