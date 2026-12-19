/* ROVA — site configuration.
 * Everything a shop owner may need to change lives in this file.
 * Prices are in Algerian Dinar (DZD). */
window.ROVA_CONFIG = {
  brand: "ROVA",
  year: 2026,

  /* --- Prices ------------------------------------------------------------ */
  /* These values are the offline defaults. When the site is served by
   * server.py the live prices and stock are loaded from the database and
   * override them automatically (see assets/js/api.js). */
  price: {
    unit: 4000,          // fallback unit price
    pair: 7000,          // fallback price for two bottles of the same colour
    noir: 4000,          // ROVA Noir — one bottle
    blanc: 4000,         // ROVA Blanc — one bottle
    pairDiscount: 1000,  // discount applied to every pair of the same colour
    maxQty: 10           // per colour, per order
  },
  // Filled by the API: { noir: { available, active }, blanc: {...} }
  stock: { noir: null, blanc: null },

  // If true, two bottles of different colours also get the 7 000 DZD price.
  mixedDiscount: false,

  /* --- Contact ----------------------------------------------------------- */
  // International format, digits only (no +, no spaces).
  whatsapp: "213665638290",
  phoneDisplay: "+213 665 638 290",
  email: "charafemed13@gmail.com",
  // Instagram handle without the @. Leave empty ("") to hide the link.
  instagram: "ROVA_Parfume",

  /* --- Orders ------------------------------------------------------------ */
  // Fallback order inbox, used only when the site is served as plain static
  // files (file://, Netlify, GitHub Pages…). When server.py is running, orders
  // go to the local database at /api/orders instead and this URL is ignored.
  // Formspree form: https://formspree.io/f/mzeekonq
  // Leave empty ("") to rely on WhatsApp + the local browser copy only.
  orderEndpoint: "https://formspree.io/f/mzeekonq",

  /* --- Misc -------------------------------------------------------------- */
  deliveryFallback: { home: 600, desk: 350 },
  maxDeliveryDays: 3
};
