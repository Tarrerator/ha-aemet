/**
 * AEMET Card — placeholder v0.0.1
 *
 * Placeholder card for the future AEMET marketplace integration.
 * Renders a placeholder image + label; no entity data yet.
 *
 * Usage:
 *   type: custom:aemet-card
 */

const PLACEHOLDER_SVG =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">` +
      `<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">` +
      `<stop offset="0" stop-color="#1e88e5"/><stop offset="1" stop-color="#0d47a1"/>` +
      `</linearGradient></defs>` +
      `<rect width="640" height="360" fill="url(#sky)"/>` +
      `<circle cx="480" cy="110" r="56" fill="#fdd835"/>` +
      `<g fill="#eceff1">` +
      `<ellipse cx="250" cy="220" rx="110" ry="52"/>` +
      `<ellipse cx="330" cy="200" rx="80" ry="44"/>` +
      `<ellipse cx="180" cy="205" rx="66" ry="38"/>` +
      `</g>` +
      `<text x="320" y="322" font-family="sans-serif" font-size="34" fill="#ffffff" text-anchor="middle">AEMET Card</text>` +
      `</svg>`
  );

class AemetCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
  }

  setConfig(config) {
    if (!config) {
      throw new Error("AEMET Card: invalid configuration");
    }
    this._config = config;
    this._render();
  }

  set hass(_hass) {
    // Placeholder: no entity data consumed yet.
  }

  _render() {
    if (!this._config || !this.shadowRoot) {
      return;
    }
    this.shadowRoot.innerHTML = `
      <style>
        .wrap { display: flex; flex-direction: column; align-items: center; padding: 16px; }
        .ph { width: 100%; max-width: 640px; border-radius: 12px; display: block; }
        .title { margin-top: 12px; font-size: 1.2em; font-weight: 600; }
        .sub { margin-top: 4px; opacity: 0.7; font-size: 0.85em; }
      </style>
      <ha-card>
        <div class="wrap">
          <img class="ph" src="${PLACEHOLDER_SVG}" alt="AEMET Card placeholder">
          <div class="title">AEMET Card</div>
          <div class="sub">Placeholder · v0.0.1 · Tarrerator/ha-aemet</div>
        </div>
      </ha-card>`;
  }

  static getStubConfig() {
    return { type: "custom:aemet-card" };
  }
}

customElements.define("aemet-card", AemetCard);

window.customCards = window.customCards || [];
window.customCards.push({
  type: "aemet-card",
  name: "AEMET Card",
  description: "Tarjeta de previsión AEMET (placeholder)",
  preview: false,
});

console.info(
  "%c AEMET-CARD %c v0.0.1 placeholder ",
  "color:#fff;background:#1565c0;font-weight:700",
  "color:#1565c0;background:#fff;font-weight:700"
);
