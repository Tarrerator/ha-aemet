# AEMET Card

![Versión](https://img.shields.io/github/v/release/Tarrerator/ha-aemet)

Tarjeta de Lovelace para Home Assistant que consulta la **previsión horaria
por municipio** de [AEMET OpenData](https://opendata.aemet.es/centrodedescargas/inicio)
y muestra los datos en crudo debajo de la imagen.

Pensada como integración para el **Marketplace** de Home Assistant (antes HACS).

## Qué hace

- Descarga la previsión horaria del municipio elegido (patrón oficial de dos
  pasos: endpoint → URL firmada de `datos`).
- Muestra una tabla con los datos en crudo: cielo, temperatura, sens. térmica,
  humedad, precipitación, nieve, viento y rachas, más las probabilidades por
  periodos y el JSON completo desplegable.
- Se refresca periódicamente (por defecto cada 30 min) y respeta el límite de
  peticiones de AEMET (429 + `Retry-After`).
- Rueda dentada (⚙) que **rota la tarjeta** y abre un formulario simple:
  - **Franja de tiempo**: 24 o 48 horas (AEMET publica ~48 h de previsión horaria).
  - **Localidad**: autocompletado sobre el listado oficial de municipios
    español con códigos INE (8131 municipios, fuente INE 2026).
  - **Clave API (token)**: con aviso de caducidad (la clave es un JWT con
    claim `exp`) y enlace para solicitarla en
    [AEMET Open Data](https://opendata.aemet.es/centrodedescargas/altaUsuario).
    La tarjeta comprueba que la clave esté completa antes de usarla: una copia
    acortada (p. ej. con «…») da un error claro en vez de un 401 críptico.

## Instalación

1. Marketplace → ⋮ → **Custom repositories** → añade
   `https://github.com/Tarrerator/ha-aemet` (categoría *Plugin*).
2. Instala **AEMET Card**.
3. Añade la tarjeta a un panel:

```yaml
type: custom:aemet-card
```

4. Pulsa la rueda dentada (⚙) de la tarjeta, introduce tu clave API y elige
   localidad y franja. **Guardar** comprueba la clave contra AEMET y la deja
   guardada en la configuración del panel (hace falta ser administrador).

## Configuración de la tarjeta (opcional)

| Clave | Valor | Por defecto |
|-------|-------|-------------|
| `horas` | `24` \| `48` | `24` |
| `municipio` | código INE de 5 dígitos (p. ej. `28079` = Madrid) | `28079` |
| `token` | clave API de AEMET OpenData | (vacío) |
| `refresco` | minutos entre actualizaciones | `30` |

El formulario **escribe en la configuración de la tarjeta dentro del panel**
(WebSocket `lovelace/config` de Home Assistant), así que las preferencias
sobreviven a recargas y se comparten entre navegadores. Guardar requiere ser
**administrador**; sin ese permiso se mantienen los valores anteriores y, si
venían de una versión antigua, se usa el puente temporal del navegador
(localStorage), que se borra solo al primer guardado con éxito.

## Notas técnicas

- Codificación de los ficheros de datos de AEMET: **ISO-8859-15** (no UTF-8).
- CORS: los endpoints de OpenData responden con `Access-Control-Allow-Origin: *`,
  por lo que la tarjeta consulta la API directamente desde el navegador.
- La clave API queda en la configuración del panel: cualquier administrador
  puede verla abriendo el editor YAML del panel. Es el mismo alcance que tiene
  una entidad `input_text`; para un almacenamiento estrictamente privado haría
  falta una integración que guarde la clave en el servidor.
- Listado de municipios: `data/municipios.json`, generado a partir de la
  «Relación de municipios y códigos» del INE (2026), con código INE de 5
  dígitos = `idmunicipio` de AEMET.
- La referencia oficial de la API: <https://gitlab.aemet.es/opendata/API>.

## Estructura del repositorio

| Fichero | Propósito |
|---------|-----------|
| `aemet-card.js` | La tarjeta (fichero único, sin build) |
| `data/municipios.json` | Listado de municipios español (INE 2026) |
| `hacs.json` | Metadatos del Marketplace (`filename`, `render_readme`) |
| `image.png` | Imagen de vista previa |

## Desarrollo

JS plano, sin bundler. Edita `aemet-card.js`, haz push y recarga el panel.
Los releases se etiquetan `vX.Y.Z` y llevan `aemet-card.js` como asset
instalable. Si sirves el fichero por URL (p. ej. jsDelivr), recuerda purgar la
caché tras cada push a `main`.

## Licencia

MIT