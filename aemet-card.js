/**
 * AEMET Card — v0.1.1
 *
 * Tarjeta de Lovelace para Home Assistant que consulta la previsión
 * horaria por municipio de AEMET OpenData y muestra los datos en crudo.
 *
 * Flujo (patrón oficial AEMET OpenData):
 *   1. GET /opendata/api/prediccion/especifica/municipio/horaria/{idmunicipio}?api_key=***
 *      -> JSON { descripcion, estado, datos, metadatos }
 *   2. GET a la URL firmada de "datos" (codificación ISO-8859-15)
 *      -> [{ nombre, provincia, id, elaborado, prediccion: { dia: [...] } }]
 *
 * Configuración de la tarjeta (opcional):
 *   type: custom:aemet-card
 *   horas: 24 | 48          (franja a mostrar; AEMET publica ~48 h)
 *   municipio: "28079"      (código INE de 5 dígitos; Madrid por defecto)
 *   token: "***"      (clave API; si se omite, se introduce en el formulario)
 *   refresco: 30            (minutos entre actualizaciones)
 *
 * La configuración introducida con la rueda dentada se guarda en el
 * navegador (localStorage) de cada usuario. La clave API puede darse de
 * alta en https://opendata.aemet.es/centrodedescargas/altaUsuario
 *
 * Repo: https://github.com/Tarrerator/ha-aemet
 */

const VERSION = "0.1.1";
const API_BASE = "https://opendata.aemet.es/opendata/api";
const ALTA_URL = "https://opendata.aemet.es/centrodedescargas/altaUsuario";

// Fuentes del listado oficial de municipios (INE 2026), en orden de intento.
// Se resuelve primero relativo a este módulo (funciona con jsDelivr y con
// instalaciones que sirvan el repo completo); fetch() no exige MIME correcto,
// por lo que raw.githubusercontent también sirve como último recurso.
const MUNICIPIOS_URLS = [
  "data/municipios.json",
  "https://cdn.jsdelivr.net/gh/Tarrerator/ha-aemet@main/data/municipios.json",
  "https://raw.githubusercontent.com/Tarrerator/ha-aemet/main/data/municipios.json",
];

const LS_CFG = "ha-aem…fig";
const LS_MUN = "ha-aem…ones";
const LS_CACHE_PREFIX = "ha-aem…e:";
const MUNICIPIOS_CACHE_MS = 7 * 24 * 3600 * 1000; // 7 días

const DEFAULTS = { horas: 24, municipio: "28079", token: "", refresco: 30 };

/* ---------------------------- utilidades ---------------------------- */

function lsGet(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function lsSet(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* almacenamiento no disponible o lleno */
  }
}

const norm = (s) =>
  String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

/** Fecha de caducidad (ms) embebida en la clave API, si es un JWT con claim exp. */
function keyExpireAt(token) {
  try {
    const part = String(token || "").split(".")[1];
    if (!part) return null;
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const json = JSON.parse(atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4)));
    return typeof json.exp === "number" ? json.exp * 1000 : null;
  } catch {
    return null;
  }
}

function fmtDate(ms) {
  try {
    return new Date(ms).toLocaleDateString("es-ES", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  } catch {
    return "";
  }
}

function fmtTime(ms) {
  try {
    return new Date(ms).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

/**
 * Convierte el payload de AEMET en filas horarias planas.
 * Cada "periodo" (00..23) de cada día se fusiona en una fila; los campos
 * ausentes quedan sin definir y se pintan como "—".
 */
function parseAemet(data, horas) {
  const top = Array.isArray(data) ? data[0] : data;
  if (!top || !top.prediccion || !Array.isArray(top.prediccion.dia)) {
    throw new Error("Formato de respuesta inesperado");
  }
  const rows = [];
  const probs = [];
  for (const dia of top.prediccion.dia) {
    const fecha = String(dia.fecha || "").slice(0, 10);
    const byPeriodo = new Map();
    const get = (p) => {
      if (!byPeriodo.has(p)) byPeriodo.set(p, { fecha, h: p });
      return byPeriodo.get(p);
    };
    for (const e of dia.estadoCielo || []) get(e.periodo).cielo = e.descripcion || e.value;
    for (const e of dia.temperatura || []) get(e.periodo).temp = e.value;
    for (const e of dia.sensTermica || []) get(e.periodo).sensT = e.value;
    for (const e of dia.humedadRelativa || []) get(e.periodo).hr = e.value;
    for (const e of dia.precipitacion || []) get(e.periodo).precip = e.value;
    for (const e of dia.nieve || []) get(e.periodo).nieve = e.value;
    for (const e of dia.vientoAndRachaMax || []) {
      const row = get(e.periodo);
      if (Array.isArray(e.direccion)) {
        row.viento = {
          dir: (e.direccion || []).join("/"),
          vel: (e.velocidad || []).join("/"),
        };
      } else if (e.value !== undefined) {
        if (!row.viento) row.viento = {};
        row.viento.racha = e.value;
      }
    }
    for (const e of dia.probPrecipitacion || [])
      probs.push({ fecha, tipo: "lluvia", periodo: e.periodo, value: e.value });
    for (const e of dia.probTormenta || [])
      probs.push({ fecha, tipo: "tormenta", periodo: e.periodo, value: e.value });
    rows.push(...byPeriodo.values());
  }
  return {
    nombre: top.nombre || "",
    provincia: top.provincia || "",
    id: top.id || "",
    elaborado: top.elaborado || "",
    fetchedAt: Date.now(),
    rows: rows.slice(0, horas),
    total: rows.length,
    probs,
  };
}

/* ------------------------------- tarjeta ------------------------------- */

class AemetCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._shell = false;
    this._flipped = false;
    this._timer = null;
    this._backoffUntil = 0;
    this._municipios = null; // [{c,n,p}]
    this._suggIndex = -1;
  }

  setConfig(config) {
    if (!config || !config.type) {
      throw new Error("AEMET Card: configuración no válida");
    }
    this._config = config || {};
    if (this._shell) this._syncForm();
  }

  set hass(_hass) {
    /* sin entidades de HA: se consume la API de AEMET directamente */
  }

  getCardSize() {
    return 6;
  }

  static getStubConfig() {
    return { type: "custom:aemet-card", horas: 24, municipio: "28079" };
  }

  /* -------------------- configuración efectiva -------------------- */

  _eff() {
    const ls = lsGet(LS_CFG) || {};
    const eff = { ...DEFAULTS, ...ls, ...(this._config || {}) };
    // Un pegado con saltos de línea o espacios internos corrompe la clave;
    // los JWT de AEMET nunca contienen espacios en blanco.
    eff.token = String(eff.token || "").replace(/\s+/g, "");
    return eff;
  }

  _saveCfg(patch) {
    const next = { ...(lsGet(LS_CFG) || {}), ...patch };
    lsSet(LS_CFG, next);
  }

  /* ------------------------- ciclo de vida ------------------------- */

  connectedCallback() {
    if (!this._shell) this._renderShell();
    this._syncForm();
    this._loadCache();
    this._fetchWeather();
    this._startTimer();
  }

  disconnectedCallback() {
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
  }

  _startTimer() {
    if (this._timer) clearInterval(this._timer);
    const minutes = Math.max(5, Number(this._eff().refresco) || 30);
    this._timer = setInterval(() => {
      if (Date.now() < this._backoffUntil) return;
      if (this._eff().token) this._fetchWeather();
    }, minutes * 60 * 1000);
  }

  /* ------------------------------ UI ------------------------------ */

  _renderShell() {
    this._shell = true;
    this.shadowRoot.innerHTML = `
      <style>
        .wrap { padding: 16px; }
        .flip { perspective: 1400px; }
        .flip-inner {
          position: relative;
          transition: transform 0.55s cubic-bezier(0.4, 0, 0.2, 1);
          transform-style: preserve-3d;
        }
        .flip.flipped .flip-inner { transform: rotateY(180deg); }
        .face { backface-visibility: hidden; -webkit-backface-visibility: hidden; }
        /* Fondo opaco: durante el giro no se ve la cara opuesta a través.
           Blanco con tema claro; con oscuro mantiene el color de tarjeta
           para que el texto siga siendo legible. */
        .face.front, .face.back {
          background: var(--ha-card-background, #fff);
          border-radius: 12px;
        }
        .face.back {
          position: absolute; inset: 0;
          transform: rotateY(180deg);
          overflow-y: auto;
        }
        .head { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
        .title { font-size: 1.15em; font-weight: 600; flex: 1; min-width: 0;
          overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .iconbtn {
          border: none; background: transparent; cursor: pointer;
          font-size: 1.15em; line-height: 1; padding: 4px 6px; border-radius: 8px;
          color: var(--secondary-text-color, #727272);
        }
        .iconbtn:hover { background: var(--divider-color, rgba(0,0,0,0.08)); }
        .ph { width: 100%; border-radius: 12px; display: block; }
        .status { margin-top: 10px; font-size: 0.9em; color: var(--secondary-text-color, #727272); min-height: 1.2em; }
        .status.error { color: var(--error-color, #db4437); }
        .tablebox { margin-top: 10px; overflow-x: auto; }
        table.raw { border-collapse: collapse; width: 100%; font-size: 0.8em;
          font-variant-numeric: tabular-nums; }
        table.raw th, table.raw td { padding: 4px 8px; text-align: left;
          border-bottom: 1px solid var(--divider-color, rgba(0,0,0,0.12)); white-space: nowrap; }
        table.raw th { color: var(--secondary-text-color, #727272); font-weight: 600; }
        .probs { margin-top: 8px; font-size: 0.78em; color: var(--secondary-text-color, #727272); }
        details.json { margin-top: 10px; font-size: 0.8em; }
        details.json summary { cursor: pointer; color: var(--secondary-text-color, #727272); }
        details.json pre { white-space: pre-wrap; word-break: break-word;
          background: var(--divider-color, rgba(0,0,0,0.06)); padding: 8px; border-radius: 8px; }
        .foot { margin-top: 10px; font-size: 0.75em; color: var(--secondary-text-color, #727272); }
        .foot a { color: inherit; }
        /* formulario */
        .form { display: flex; flex-direction: column; gap: 14px; min-height: 100%; }
        .fhead { display: flex; align-items: center; }
        .fhead .title { font-size: 1.05em; }
        .field { display: flex; flex-direction: column; gap: 4px; position: relative; }
        .field label { font-size: 0.85em; font-weight: 600;
          color: var(--secondary-text-color, #727272); }
        .field input, .field select {
          font: inherit; padding: 8px 10px; border-radius: 8px;
          border: 1px solid var(--divider-color, rgba(0,0,0,0.25));
          background: var(--card-background-color, #fff);
          color: var(--primary-text-color, #212121); width: 100%; box-sizing: border-box;
        }
        .hint { font-size: 0.75em; color: var(--secondary-text-color, #727272); }
        .hint a { color: var(--primary-color, #03a9f4); }
        .selname { font-size: 0.85em; }
        .sugg {
          position: absolute; top: 100%; left: 0; right: 0; z-index: 30;
          max-height: 220px; overflow-y: auto; margin-top: 2px;
          border: 1px solid var(--divider-color, rgba(0,0,0,0.25)); border-radius: 8px;
          background: var(--card-background-color, #fff);
          box-shadow: 0 6px 18px rgba(0,0,0,0.18);
        }
        .sugg div { padding: 7px 10px; cursor: pointer; font-size: 0.9em; }
        .sugg div:hover, .sugg div.active { background: var(--divider-color, rgba(0,0,0,0.08)); }
        .sugg .code { color: var(--secondary-text-color, #727272); font-size: 0.85em; margin-left: 6px; }
        .btnrow { display: flex; gap: 10px; margin-top: 4px; }
        .btn {
          font: inherit; padding: 8px 16px; border-radius: 8px; cursor: pointer;
          border: 1px solid var(--divider-color, rgba(0,0,0,0.25));
          background: transparent; color: var(--primary-text-color, #212121);
        }
        .btn.primary {
          background: var(--primary-color, #03a9f4); border-color: transparent;
          color: #fff; font-weight: 600;
        }
        .exp.ok { color: var(--success-color, #43a047); }
        .exp.warn { color: var(--error-color, #db4437); }
      </style>
      <ha-card>
        <div class="wrap">
          <div class="flip" id="flip">
            <div class="flip-inner" id="flipInner">
              <!-- cara frontal -->
              <div class="face front">
                <div class="head">
                  <div class="title" id="title">AEMET</div>
                  <button class="iconbtn" id="btnRefresh" title="Actualizar">&#8635;</button>
                  <button class="iconbtn" id="btnGear" title="Configuración">&#9881;</button>
                </div>
                <img class="ph" id="ph" alt="AEMET" />
                <div class="status" id="status"></div>
                <div class="tablebox" id="tablebox"></div>
                <div class="probs" id="probs"></div>
                <details class="json" id="jsonbox" style="display:none">
                  <summary>Ver JSON crudo (datos AEMET)</summary>
                  <pre id="jsonpre"></pre>
                </details>
                <div class="foot" id="foot"></div>
              </div>
              <!-- cara trasera: formulario -->
              <div class="face back" id="faceBack" aria-hidden="true">
                <div class="form">
                  <div class="fhead">
                    <div class="title">Configuración AEMET</div>
                    <button class="iconbtn" id="btnClose" title="Cerrar">&#10005;</button>
                  </div>
                  <div class="field">
                    <label for="fHoras">Franja de tiempo</label>
                    <select id="fHoras">
                      <option value="24">Próximas 24 horas</option>
                      <option value="48">Próximas 48 horas</option>
                    </select>
                    <span class="hint">AEMET OpenData publica la previsión horaria para ~48 horas.</span>
                  </div>
                  <div class="field">
                    <label for="fMun">Localidad</label>
                    <input id="fMun" type="text" autocomplete="off"
                      placeholder="Escribe para buscar (p. ej. Madrid)" />
                    <div class="sugg" id="fSugg" style="display:none"></div>
                    <span class="selname" id="fMunSel"></span>
                    <span class="hint" id="fMunHint"></span>
                  </div>
                  <div class="field">
                    <label for="fToken">Clave API (token)</label>
                    <input id="fToken" type="password" autocomplete="off" spellcheck="false" />
                    <span class="hint exp" id="fExp"></span>
                    <span class="hint">¿No tienes clave?
                      <a href="${ALTA_URL}" target="_blank" rel="noopener noreferrer">Solicítala en AEMET Open Data</a>
                    </span>
                  </div>
                  <div class="btnrow">
                    <button class="btn primary" id="fSave">Guardar</button>
                    <button class="btn" id="fCancel">Cancelar</button>
                  </div>
                  <span class="hint">Los ajustes se guardan en este navegador (localStorage).</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </ha-card>`;

    // Imagen placeholder (se conserva la de la v0.0.1)
    this.shadowRoot.getElementById("ph").src =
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

    const $ = (id) => this.shadowRoot.getElementById(id);
    $("btnGear").addEventListener("click", () => this._openForm());
    $("btnClose").addEventListener("click", () => this._closeForm(false));
    $("fCancel").addEventListener("click", () => this._closeForm(false));
    $("fSave").addEventListener("click", () => this._saveForm());
    $("btnRefresh").addEventListener("click", () => this._fetchWeather());

    const munInput = $("fMun");
    munInput.addEventListener("input", () => this._filterMun());
    munInput.addEventListener("keydown", (ev) => this._munKey(ev));
    munInput.addEventListener("blur", () =>
      setTimeout(() => this._hideSugg(), 150)
    );

    const tokenInput = $("fToken");
    tokenInput.addEventListener("input", () => this._updateExpHint());
  }

  /* ------------------------- formulario ------------------------- */

  _openForm() {
    const eff = this._eff();
    const $ = (id) => this.shadowRoot.getElementById(id);
    $("fHoras").value = String(eff.horas);
    $("fMun").value = "";
    $("fToken").value = eff.token || "";
    this._selectedMun = eff.municipio;
    this._updateMunSel();
    this._updateExpHint();
    this._loadMunicipios();
    this._setFlip(true);
  }

  _closeForm(save) {
    if (save) this._saveForm();
    else this._setFlip(false);
  }

  _saveForm() {
    const $ = (id) => this.shadowRoot.getElementById(id);
    const horas = Number($("fHoras").value) || 24;
    const token = $("fToken").value.replace(/\s+/g, "");
    const patch = { horas, token };
    if (this._selectedMun) patch.municipio = this._selectedMun;
    this._saveCfg(patch);
    // El formulario guarda en localStorage; la config YAML (if any) mandaría
    // sobre esas claves, así que refrescamos el timer con la config efectiva.
    this._setFlip(false);
    this._startTimer();
    this._fetchWeather();
  }

  _setFlip(flipped) {
    this._flipped = flipped;
    const flip = this.shadowRoot.getElementById("flip");
    flip.classList.toggle("flipped", flipped);
    this.shadowRoot.getElementById("faceBack").setAttribute(
      "aria-hidden",
      flipped ? "false" : "true"
    );
  }

  _syncForm() {
    if (!this._shell) return;
    const eff = this._eff();
    const $ = (id) => this.shadowRoot.getElementById(id);
    if ($("fHoras")) $("fHoras").value = String(eff.horas);
    if ($("fToken")) $("fToken").value = eff.token || "";
    this._selectedMun = eff.municipio;
    this._updateMunSel();
  }

  _updateExpHint() {
    const $ = (id) => this.shadowRoot.getElementById(id);
    const el = $("fExp");
    const token = $("fToken").value.trim();
    const exp = keyExpireAt(token);
    el.classList.remove("ok", "warn");
    if (!exp) {
      el.textContent = "";
      return;
    }
    const days = Math.round((exp - Date.now()) / 86400000);
    if (days <= 0) {
      el.textContent = `Clave caducada el ${fmtDate(exp)}`;
      el.classList.add("warn");
    } else {
      el.textContent = `Clave válida hasta ${fmtDate(exp)} (quedan ${days} días)`;
      el.classList.add("ok");
    }
  }

  /* ------------------------ localidades ------------------------ */

  async _loadMunicipios() {
    const cached = lsGet(LS_MUN);
    if (cached && Array.isArray(cached.data) && Date.now() - (cached.ts || 0) < MUNICIPIOS_CACHE_MS) {
      this._municipios = cached.data;
      return;
    }
    if (this._municipios) return;
    for (const url of MUNICIPIOS_URLS) {
      try {
        const abs = new URL(url, import.meta.url).href;
        const res = await fetch(abs);
        if (!res.ok) continue;
        const data = await res.json();
        if (!Array.isArray(data) || !data.length) continue;
        this._municipios = data;
        lsSet(LS_MUN, { ts: Date.now(), data });
        return;
      } catch {
        /* siguiente fuente */
      }
    }
    this.shadowRoot.getElementById("fMunHint").textContent =
      "No se pudo cargar el listado de localidades; puedes introducir el código INE de 5 dígitos.";
  }

  _filterMun() {
    const q = norm(this.shadowRoot.getElementById("fMun").value.trim());
    const box = this.shadowRoot.getElementById("fSugg");
    this._suggIndex = -1;
    if (!q || !this._municipios) {
      this._hideSugg();
      return;
    }
    const scored = [];
    for (const m of this._municipios) {
      const n = norm(m.n);
      const p = norm(m.p);
      let score = 99;
      if (n.startsWith(q)) score = 0;
      else if (n.includes(q)) score = 1;
      else if (m.c.startsWith(q)) score = 2;
      else if (p.includes(q)) score = 3;
      if (score < 99) scored.push([score, m]);
    }
    scored.sort((a, b) => a[0] - b[0] || a[1].n.localeCompare(b[1].n, "es"));
    const top = scored.slice(0, 12).map((x) => x[1]);
    if (!top.length) {
      this._hideSugg();
      return;
    }
    box.innerHTML = "";
    for (const m of top) {
      const div = document.createElement("div");
      div.textContent = `${m.n} (${m.p})`;
      const code = document.createElement("span");
      code.className = "code";
      code.textContent = m.c;
      div.appendChild(code);
      div.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        this._pickMun(m);
      });
      box.appendChild(div);
    }
    box.style.display = "block";
    this._suggList = top;
  }

  _munKey(ev) {
    const box = this.shadowRoot.getElementById("fSugg");
    const items = box ? [...box.children] : [];
    if (!items.length || box.style.display === "none") return;
    if (ev.key === "ArrowDown") {
      ev.preventDefault();
      this._suggIndex = Math.min(this._suggIndex + 1, items.length - 1);
    } else if (ev.key === "ArrowUp") {
      ev.preventDefault();
      this._suggIndex = Math.max(this._suggIndex - 1, 0);
    } else if (ev.key === "Enter") {
      ev.preventDefault();
      const pick = items[this._suggIndex >= 0 ? this._suggIndex : 0];
      if (pick && this._suggList) this._pickMun(this._suggList[this._suggIndex >= 0 ? this._suggIndex : 0]);
      return;
    } else if (ev.key === "Escape") {
      this._hideSugg();
      return;
    } else {
      return;
    }
    items.forEach((el, i) => el.classList.toggle("active", i === this._suggIndex));
  }

  _pickMun(m) {
    this._selectedMun = m.c;
    this.shadowRoot.getElementById("fMun").value = `${m.n} (${m.p})`;
    this._hideSugg();
    this._updateMunSel();
  }

  _updateMunSel() {
    const el = this.shadowRoot.getElementById("fMunSel");
    if (!el) return;
    const code = this._selectedMun || this._eff().municipio;
    const m = this._municipios && this._municipios.find((x) => x.c === code);
    el.textContent = m ? `Seleccionada: ${m.n} (${m.p}) · ${m.c}` : `Código actual: ${code}`;
  }

  _hideSugg() {
    const box = this.shadowRoot.getElementById("fSugg");
    if (box) {
      box.style.display = "none";
      box.innerHTML = "";
    }
  }

  /* --------------------------- datos --------------------------- */

  _cacheKey() {
    return LS_CACHE_PREFIX + this._eff().municipio;
  }

  _loadCache() {
    const cached = lsGet(this._cacheKey());
    if (cached && cached.rows) {
      this._payload = cached;
      this._renderData(cached);
      this._setStatus(`Datos de ${fmtTime(cached.fetchedAt)} (caché). Actualizando…`);
    }
  }

  _setStatus(text, isError) {
    const el = this.shadowRoot.getElementById("status");
    if (!el) return;
    el.textContent = text || "";
    el.classList.toggle("error", !!isError);
  }

  async _fetchWeather() {
    const eff = this._eff();
    if (!eff.token) {
      this._setStatus("Falta la clave API de AEMET. Pulsa ⚙ para configurarla.", true);
      return;
    }
    if (Date.now() < this._backoffUntil) return;
    this._setStatus("Actualizando…");
    try {
      const url =
        `${API_BASE}/prediccion/especifica/municipio/horaria/` +
        `${encodeURIComponent(eff.municipio)}?api_key=***}`;
      const res = await fetch(url);
      if (res.status === 401 || res.status === 403) {
        throw Object.assign(
          new Error(`Clave API rechazada por AEMET (HTTP ${res.status})`),
          { kind: "auth" }
        );
      }
      if (res.status === 429) {
        const wait = Number(res.headers.get("Retry-After")) || 60;
        this._backoffUntil = Date.now() + wait * 1000;
        throw Object.assign(new Error(`Límite de peticiones (429). Reintento en ${wait}s`), {
          kind: "rate",
        });
      }
      if (!res.ok) throw new Error("HTTP " + res.status);
      const meta = await res.json();
      if (!meta || !meta.datos) {
        throw new Error((meta && meta.descripcion) || "Respuesta inesperada de AEMET");
      }
      const res2 = await fetch(meta.datos);
      if (!res2.ok) throw new Error("HTTP " + res2.status + " al descargar los datos");
      const buf = await res2.arrayBuffer();
      // AEMET sirve estos ficheros en ISO-8859-15, no en UTF-8.
      const text = new TextDecoder("iso-8859-15").decode(buf);
      const payload = parseAemet(JSON.parse(text), Number(eff.horas) || 24);
      this._payload = payload;
      lsSet(this._cacheKey(), payload);
      this._renderData(payload);
      const exp = keyExpireAt(eff.token);
      const expTxt =
        exp && exp - Date.now() < 30 * 86400000
          ? ` · tu clave caduca el ${fmtDate(exp)}`
          : "";
      this._setStatus("");
      this._setFoot(payload, `Actualizado: ${fmtTime(payload.fetchedAt)}${expTxt}`);
    } catch (err) {
      if (err && err.kind === "auth") {
        this._setStatus(err.message + ". Pulsa ⚙ y revísala.", true);
        if (!this._flipped) this._openForm();
      } else if (err && err.kind === "rate") {
        this._setStatus(err.message, true);
      } else {
        this._setStatus("Error al consultar AEMET: " + (err.message || err), true);
      }
    }
  }

  /* -------------------------- renderizado -------------------------- */

  _renderData(p) {
    const $ = (id) => this.shadowRoot.getElementById(id);
    const title = $("title");
    title.textContent = p.nombre
      ? `AEMET · ${p.nombre}${p.provincia ? ` (${p.provincia})` : ""}`
      : `AEMET · ${this._eff().municipio}`;

    const cell = (v) => (v === undefined || v === null || v === "" ? "—" : v);
    const wind = (v) => (v && v.dir ? `${v.dir} ${cell(v.vel)}` : "—");

    let html =
      `<table class="raw"><thead><tr>` +
      `<th>Hora</th><th>Cielo</th><th>T°</th><th>SR°</th><th>HR%</th>` +
      `<th>mm</th><th>Nieve</th><th>Viento</th><th>Racha</th>` +
      `</tr></thead><tbody>`;
    for (const r of p.rows) {
      const dia = r.fecha ? r.fecha.slice(8, 10) + "/" + r.fecha.slice(5, 7) : "";
      html +=
        `<tr><td>${dia} ${r.h}h</td><td>${cell(r.cielo)}</td>` +
        `<td>${cell(r.temp)}</td><td>${cell(r.sensT)}</td><td>${cell(r.hr)}</td>` +
        `<td>${cell(r.precip)}</td><td>${cell(r.nieve)}</td>` +
        `<td>${wind(r.viento)}</td><td>${cell(r.viento && r.viento.racha)}</td></tr>`;
    }
    html += "</tbody></table>";
    $("tablebox").innerHTML = html;

    // Probabilidades por periodos (formato AEMET: "0107" = 01–07)
    if (p.probs && p.probs.length) {
      const byFecha = new Map();
      for (const pr of p.probs) {
        const key = pr.fecha || "";
        if (!byFecha.has(key)) byFecha.set(key, []);
        byFecha.get(key).push(pr);
      }
      const parts = [];
      for (const [fecha, list] of byFecha) {
        const dia = fecha ? fecha.slice(8, 10) + "/" + fecha.slice(5, 7) : "";
        for (const pr of list) {
          const per =
            pr.periodo && pr.periodo.length === 4
              ? `${pr.periodo.slice(0, 2)}–${pr.periodo.slice(2)}`
              : pr.periodo;
          parts.push(`${dia} ${per}h ${pr.tipo} ${pr.value}%`);
        }
      }
      $("probs").textContent = "Probabilidades por periodos: " + parts.join(" · ");
    } else {
      $("probs").textContent = "";
    }

    $("jsonbox").style.display = "";
    $("jsonpre").textContent = JSON.stringify(
      { rows: p.rows, probs: p.probs, elaborado: p.elaborado },
      null,
      1
    );
    this._setFoot(p, `Actualizado: ${fmtTime(p.fetchedAt)}`);
  }

  _setFoot(p, extra) {
    const el = this.shadowRoot.getElementById("foot");
    const elabor = p.elaborado ? `Elaborado AEMET: ${p.elaborado.replace("T", " ")}` : "";
    el.innerHTML =
      `${elabor}${extra ? " · " + extra : ""} · ` +
      `${p.rows.length} h de ${p.total} disponibles · ` +
      `ha-aemet v${VERSION} · datos: <a href="https://opendata.aemet.es" target="_blank" rel="noopener noreferrer">AEMET OpenData</a>`;
  }
}

customElements.define("aemet-card", AemetCard);

window.customCards = window.customCards || [];
window.customCards.push({
  type: "aemet-card",
  name: "AEMET Card",
  description: "Previsión horaria por municipio de AEMET OpenData (datos en crudo)",
  preview: false,
});

console.info(
  `%c AEMET-CARD %c v${VERSION} `,
  "color:#fff;background:#1565c0;font-weight:700",
  "color:#1565c0;background:#fff;font-weight:700"
);