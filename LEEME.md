# Lector de partituras

Página web que lee la foto de una partitura y la toca con sus instrumentos. Todo corre en el
navegador: no hay servidor y la foto no sale del aparato.

## Probar en tu computadora

```bash
cd web
python3 -m http.server 8000
```

Abre http://localhost:8000. Para publicarla basta subir la carpeta `web` a cualquier sitio de
páginas estáticas (GitHub Pages, Render, Netlify).

## Cómo funciona

1. `web/lector/lector.js` reparte el trabajo. `obrero-python.js` corre homr (Python, con Pyodide)
   y `obrero-modelo.js` ejecuta las redes con ONNX Runtime; hay varios en paralelo.
2. `web/lector/lector.py` une homr con la página: endereza la foto, completa pentagramas
   cortados, ubica cada nota en la foto y lee los nombres de los instrumentos.
3. `web/js/partitura.js` guarda la partitura (MusicXML), arma repeticiones y ligaduras, marca los
   compases que no cuadran y permite corregir.
4. `web/js/tocador.js` toca con SpessaSynth; hay un archivo de sonido por instrumento en `web/sonidos`.
5. `web/js/nombres.js` e `instrumentos.js` pasan de “Clarinet in B♭” a clarinete que suena un tono abajo.

## Rehacer los archivos pesados

- Modelos: `herramientas/comprimir_modelos.py` y luego `herramientas/empacar_modelos.py`.
- Sonidos: `herramientas/partir_sonidos.mjs` con `FluidR3Mono_GM.sf3`.
- Ejemplo: `herramientas/crear_ejemplo.py`.
- Leer una foto sin navegador, para medir: `herramientas/leer_nativo.py`.

## Licencias

| Pieza | Licencia |
|---|---|
| homr 1.0.0 (lector de notas, sin cambios) | AGPL-3.0, con permiso para usarlo en apps si se muestra el aviso |
| Pesos de homr (comprimidos a 8 bits) | CC BY-SA 4.0 |
| PP-OCRv6 y RapidOCR (nombres de instrumentos) | Apache 2.0 |
| FluidR3Mono GM (sonidos) | MIT |
| SpessaSynth | Apache 2.0 |
| Verovio | LGPL 3.0 |
| Pyodide / ONNX Runtime | MPL 2.0 / MIT |
| OpenCV, NumPy, Pillow | Apache 2.0, BSD, MIT-CMU |

El aviso de homr está en “Créditos y licencias”, dentro de la página. No lo quites.
