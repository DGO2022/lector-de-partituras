# Lector de partituras

Página web que lee la foto o el PDF de una partitura y la toca con sus instrumentos. Todo corre en el
navegador: no hay servidor y la foto no sale del aparato.

## Probar en tu computadora

```bash
cd docs
python3 -m http.server 8000
```

Abre http://localhost:8000. La página está en `docs` porque GitHub Pages publica desde esa carpeta:
cada cambio que llega a `main` se publica solo.

La primera visita descarga unos 140 MB; después el navegador los reutiliza.

## Qué tan bien lee

Notas con altura y momento correctos (F1), medidas con partituras impresas:

| Prueba | Acierto |
|---|---|
| 16 fotos reales de celular, piano difícil | 94% |
| 12 escaneos reales | 93% (la peor página, 46%) |

Falla más en tresillos, piano muy cargado y barras punteadas. No lee partituras escritas a mano,
tablatura ni batería. Lo que falle se corrige tocando la nota.

## Cómo funciona

1. `docs/lector/lector.js` reparte el trabajo. `obrero-python.js` corre homr (Python, con Pyodide)
   y `obrero-modelo.js` ejecuta las redes con ONNX Runtime; hay varios en paralelo.
2. `docs/lector/lector.py` une homr con la página: endereza la foto, completa pentagramas
   cortados, ubica cada nota en la foto y lee los nombres de los instrumentos.
3. `docs/js/partitura.js` guarda la partitura (MusicXML), arma repeticiones y ligaduras, marca los
   compases que no cuadran y permite corregir.
4. `docs/js/tocador.js` toca con SpessaSynth; hay un archivo de sonido por instrumento en `docs/sonidos`.
   `docs/js/reloj-audio.js` pone al sintetizador en hora con el metrónomo.
5. `docs/js/pdf.js` abre los PDF con PDF.js y dibuja solo las páginas elegidas.
6. `docs/js/nombres.js` e `instrumentos.js` pasan de “Clarinet in B♭” a clarinete que suena un tono abajo.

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
| PDF.js | Apache 2.0 |
| Pyodide / ONNX Runtime | MPL 2.0 / MIT |
| OpenCV, NumPy, Pillow | Apache 2.0, BSD, MIT-CMU |

Los textos están en `docs/licencias`. El código original de cada pieza:
[homr](https://github.com/liebharc/homr),
[RapidOCR](https://github.com/RapidAI/RapidOCR),
[Verovio](https://github.com/rism-digital/verovio),
[SpessaSynth](https://github.com/spessasus/spessasynth_lib),
[Pyodide](https://github.com/pyodide/pyodide) y
[ONNX Runtime](https://github.com/microsoft/onnxruntime).

El aviso de homr está en “Créditos y licencias”, dentro de la página. No lo quites.
