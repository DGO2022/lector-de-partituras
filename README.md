# Lector de partituras

**Ábrelo aquí: https://dgo2022.github.io/lector-de-partituras/**

Página web que lee una partitura y la toca con sus instrumentos. Acepta un PDF o varias imágenes: las
páginas de una partitura larga se ponen en orden y suenan como una sola obra. Todo corre en el
navegador: no hay servidor y la partitura no sale del aparato.

## Instalarlo en el celular

En Android, ábrelo en Chrome y toca **Instalar como aplicación** en la portada, o en el menú de los tres
puntos elige **Agregar a la pantalla principal**. Queda con su ícono, a pantalla completa y con una
animación corta al abrir. Los cambios que publiques se ven al volver a abrirlo.

Ya instalado, guarda en segundo plano unos 16 MB y desde ahí abre, lee PDF y toca sin internet. Para leer
fotos sin internet hay que haber leído una antes con conexión: ahí baja los 140 MB del lector.

## Probar en tu computadora

```bash
cd docs
python3 -m http.server 8000
```

Abre http://localhost:8000. La página está en `docs` porque GitHub Pages publica desde esa carpeta:
cada cambio que llega a `main` se publica solo.

Leer una foto o un escaneo descarga unos 140 MB la primera vez; después el navegador los reutiliza.
Los PDF hechos con MuseScore no los necesitan.

## Qué tan bien lee

Notas con altura y momento correctos, comparadas con el archivo original:

| Prueba | Acierto |
|---|---|
| PDF de MuseScore: 3 partituras generales de 15 a 25 instrumentos | 100% |
| PDF de MuseScore: otras 20 obras, no usadas para ajustar el lector | 99% |
| Imágenes nítidas de partituras generales (21 páginas) | 99%, sin la percusión |
| 16 fotos reales de celular, piano difícil | 94% |
| 12 escaneos reales | 93% (la peor página, 46%) |

En fotos falla más en tresillos, piano muy cargado y barras punteadas, y no lee la percusión de una
línea (la página avisa cuál faltó). No lee partituras escritas a mano ni tablatura. Lo que falle se
corrige tocando la nota. Falta probarla en más celulares, y con PDF de programas distintos de MuseScore.

## Cómo funciona

1. `docs/js/simbolos.js` lee los PDF hechos con un programa de partituras. Ahí las notas vienen
   escritas como letras musicales (SMuFL), así que no hay que adivinarlas en la imagen: junta todos
   los pentagramas de cada sistema, la percusión y también las hojas sueltas de cada músico.
   Si el PDF es un escaneo, se lee como una foto.
2. `docs/lector/lector.js` reparte el trabajo. `obrero-python.js` corre homr (Python, con Pyodide)
   y `obrero-modelo.js` ejecuta las redes con ONNX Runtime; hay varios en paralelo.
3. `docs/lector/lector.py` une homr con la página: endereza la foto, completa pentagramas
   cortados, busca los que homr se saltó, corrige tresillos que no lo son, ubica cada nota en la foto y lee los nombres de los instrumentos.
4. `docs/js/partitura.js` guarda la partitura (MusicXML), une las páginas parte por parte (aunque una
   traiga menos instrumentos), arma repeticiones y ligaduras, marca los compases que no cuadran y
   permite corregir.
5. `docs/js/tocador.js` toca con SpessaSynth; hay un archivo de sonido por instrumento en `docs/sonidos`.
   `docs/js/reloj-audio.js` pone al sintetizador en hora con el metrónomo.
6. `docs/js/pdf.js` abre los PDF con PDF.js y dibuja solo las páginas elegidas.
7. `docs/js/nombres.js` e `instrumentos.js` pasan de “Clarinet in B♭” a clarinete que suena un tono abajo.

8. `docs/manifest.webmanifest` y `docs/sw.js` permiten instalarlo. `sw.js` pide siempre el código a la red
   y guarda una copia para cuando no hay. Lo pesado (`vendor` y `sonidos`) lo guarda al usarlo: si
   cambias algo en esas carpetas, sube el número de `PESADO` en `sw.js`.

## Rehacer los archivos pesados

- Modelos: `herramientas/comprimir_modelos.py` y luego `herramientas/empacar_modelos.py`.
- Sonidos: `herramientas/partir_sonidos.mjs` con `FluidR3Mono_GM.sf3`.
- Ejemplo: `herramientas/crear_ejemplo.py`. La partitura de la portada (`docs/ejemplo/portada.svg`) es ese mismo
  ejemplo, dibujado con Verovio.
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
