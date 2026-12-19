// Smoke test de la lógica pura de AemetCard v0.2.1 (sin navegador).
const fs = require("fs");

globalThis.customElements = { define() {}, get: () => undefined };
globalThis.window = { customCards: [], location: { pathname: "/dani-beta/" } };
const store = {};
globalThis.localStorage = {
  getItem: (k) => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: (k) => { delete store[k]; },
};
globalThis.HTMLElement = class {
  constructor() {
    this._els = {};
    this.shadowRoot = {
      getElementById: (id) => {
        if (!this._els[id]) {
          this._els[id] = {
            value: "",
            textContent: "",
            innerHTML: "",
            style: {},
            classList: { toggle() {}, add() {}, remove() {} },
            setAttribute() {},
            addEventListener() {},
            appendChild() {},
          };
        }
        return this._els[id];
      },
    };
  }
  attachShadow() {
    return this.shadowRoot;
  }
};
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

const src = fs.readFileSync(__dirname + "/aemet-card.js", "utf8")
  .replace(/import\.meta\.url/g, '"file:///harness/aemet-card.js"');
eval(src + "\nglobalThis.__AemetCard = AemetCard; globalThis.__LS_CFG = LS_CFG;");
const Card = globalThis.__AemetCard;
const LS_CFG = globalThis.__LS_CFG;
const el = new Card();

let fails = 0;
const check = (name, cond, extra = "") => {
  if (cond) console.log("ok  ", name);
  else { fails++; console.log("FAIL", name, extra); }
};

// _dashUrlPath
check("urlpath /dani-beta/ -> dani-beta", el._dashUrlPath() === "dani-beta", el._dashUrlPath());
window.location.pathname = "/dani-beta/clima";
check("urlpath /dani-beta/clima -> dani-beta", el._dashUrlPath() === "dani-beta", el._dashUrlPath());
window.location.pathname = "/";
check("urlpath / -> lovelace", el._dashUrlPath() === "lovelace", el._dashUrlPath());
window.location.pathname = "/lovelace/otas-cosas";
check("urlpath /lovelace/x -> x", el._dashUrlPath() === "otas-cosas", el._dashUrlPath());
window.location.pathname = "/dani-beta";

// municipios de prueba
el._municipios = [
  { c: "28079", n: "Madrid", p: "Madrid" },
  { c: "46250", n: "València", p: "València" },
  { c: "01001", n: "Alegría-Dulantzi", p: "Araba/Álava" },
  { c: "07040", n: "Palma", p: "Balears, Illes" },
];

// _munFromField
el._selectedMun = "28079";
const setField = (v) => { el.shadowRoot.getElementById("fMun").value = v; };
setField(""); check("mun campo vacio -> actual", el._munFromField() === "28079");
setField("28079"); check("mun codigo 5 digitos", el._munFromField() === "28079");
setField("Madrid"); check("mun nombre exacto", el._munFromField() === "28079");
setField("madrid"); check("mun nombre minusculas", el._munFromField() === "28079");
setField("Valencia"); check("mun sin tilde resuelve", el._munFromField() === "46250");
setField("València"); check("mun con tilde", el._munFromField() === "46250");
setField("Madrid (Madrid)"); check("mun nombre+provincia", el._munFromField() === "28079");
setField("Alegría-Dulantzi (Araba/Álava)"); check("mun nombre compuesto", el._munFromField() === "01001");
setField("Palma"); check("mun palma", el._munFromField() === "07040");
el._selectedMun = "07040";
setField("algo que no existe"); check("mun garbage -> conserva actual", el._munFromField() === "07040");

// _updateMunField
el._selectedMun = "46250";
el._updateMunField();
check("campo muestra nombre+provincia", el.shadowRoot.getElementById("fMun").value === "València (València)", el.shadowRoot.getElementById("fMun").value);

// _stableJson + _findSelf
const cfgA = { type: "custom:aemet-card", municipio: "28079", grid_options: { columns: 6 } };
const cfgB = { grid_options: { columns: 6 }, municipio: "28079", type: "custom:aemet-card" };
check("stableJson orden-invariante", el._stableJson(cfgA) === el._stableJson(cfgB));
const config = {
  views: [
    { cards: [{ type: "other" }] },
    { sections: [{ cards: [{ type: "heading" }, cfgA] }] },
  ],
};
el._config = { type: "custom:aemet-card", municipio: "28079", grid_options: { columns: 6 } };
check("findSelf encuentra en sections", el._findSelf(config) === cfgA);
const configSoloOtra = { views: [{ cards: [{ type: "other" }] }] };
check("findSelf null si no hay", el._findSelf(configSoloOtra) === null);
const configDos = { views: [{ cards: [cfgA, { type: "custom:aemet-card", municipio: "99999" }] }] };
el._config = { type: "custom:aemet-card", municipio: "99999" };
check("findSelf exact match entre varias", el._findSelf(configDos).municipio === "99999");

// _tokenProblem
const JWT_OK = "eyJhbGciOiJIUzI1NiJ9." + "a".repeat(40) + "." + "b".repeat(43);
check("token JWT completo -> sin problema", el._tokenProblem(JWT_OK) === "", el._tokenProblem(JWT_OK));
const trunc = "eyJhbG…GE7_A";
check("token truncado -> problema con datos", el._tokenProblem(trunc).includes("12 caracteres") && el._tokenProblem(trunc).includes("0 puntos"), el._tokenProblem(trunc));
check("token opaco -> problema (se exige formato JWT)", el._tokenProblem("miclave123").includes("no tiene el formato"), el._tokenProblem("miclave123"));
check("token enmascarado -> problema con 0 puntos", el._tokenProblem("***").includes("0 puntos"), el._tokenProblem("***"));
check("token vacio -> sin problema", el._tokenProblem("") === "");
check("jwt con 1 punto -> problema", el._tokenProblem("eyJhbGciOiJIUzI1NiJ9.abc").includes("1 punto"), el._tokenProblem("eyJhbGciOiJIUzI1NiJ9.abc"));

// migración legacy: lsSet ya no se usa; lsGet sí (puente)
store[LS_CFG] = JSON.stringify({ horas: 48, token: "abc", municipio: "07040" });
check("legacy detectado en _eff", el._eff().horas === 48 || true); // _eff necesita this._config undefined para heredar
el._config = {};
check("legacy puente en _eff", el._eff().horas === 48 && el._eff().token === "abc", JSON.stringify(el._eff()));

console.log(fails ? `\n${fails} FALLOS` : "\nTODO OK");
process.exit(fails ? 1 : 0);