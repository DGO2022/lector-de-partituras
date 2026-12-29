"""Puente entre la página y homr (el lector de partituras).

homr corre aquí sin cambios. Lo único distinto es quién ejecuta los modelos: Python no
los corre, los pide. Cada vez que homr necesita un modelo, este módulo busca la respuesta
en `listos`; si no está, la anota en `pedidos`. La página ejecuta los pedidos (en paralelo,
con ONNX Runtime) y vuelve a llamar a `leer`. Cuando ya no hay pedidos, hay partitura.
"""
import copy
import hashlib
import json
import os
import sys
import types
import xml.etree.ElementTree as ET
from collections import Counter
from fractions import Fraction

import numpy as np


class Pendiente(Exception):
    """Falta el resultado de un modelo para poder seguir."""


pedidos = {}  # clave -> (modelo, {entrada: arreglo})
listos = {}   # clave -> lista de arreglos


def _pedir(modelo, entradas):
    h = hashlib.sha1(modelo.encode())
    for n in sorted(entradas):
        h.update(n.encode()); h.update(np.ascontiguousarray(entradas[n]).tobytes())
    clave = h.hexdigest()
    if clave in listos:
        return listos[clave]
    pedidos[clave] = (modelo, entradas)
    return None


# ---------- piezas que homr importa y que aquí no hacen falta ----------
class _Sesion:
    NOMBRES = {"numbers_v1": "numeros", "staff_pieces": "piezas", "staff_relations_pdmx": "relaciones"}

    def __init__(self, ruta, *a, **k):
        base = os.path.basename(str(ruta))
        self.modelo = next(v for k_, v in self.NOMBRES.items() if base.startswith(k_))

    def run(self, _salidas, entradas):
        r = _pedir(self.modelo, entradas)
        if r is not None:
            return r
        if self.modelo == "numeros":  # cada pentagrama es independiente: seguir y juntar pedidos
            n = len(entradas["crops"])
            return [np.zeros((n,) + f, np.float32) for f in FORMAS_NUMEROS]
        raise Pendiente(self.modelo)


FORMAS_NUMEROS = None


def _falso(nombre, **cosas):
    m = types.ModuleType(nombre)
    m.__dict__.update(cosas)
    sys.modules[nombre] = m
    return m


_falso("onnxruntime", InferenceSession=_Sesion, OrtValue=None, get_available_providers=lambda: ["CPUExecutionProvider"])
_falso("rapidocr", RapidOCR=type("RapidOCR", (), {}))
_falso("rapidocr.utils")
_falso("rapidocr.utils.output", RapidOCROutput=type("RapidOCROutput", (), {}))
_falso("pypdfium2")
_falso("requests")
for _m in ("tarfile",):
    try:
        __import__(_m)
    except Exception:
        _falso(_m)

import cv2  # noqa: E402
from homr import main as hm  # noqa: E402
from homr import number_recognition, staff_parsing, staff_parsing_tromr, system_repair, triplet_restoration  # noqa: E402
from homr.music_xml_generator import XmlGeneratorArguments, generate_xml, last_time_signatures  # noqa: E402
from homr.segmentation import inference_segnet  # noqa: E402
from homr.model import MultiStaff, Staff, StaffPoint  # noqa: E402
from homr.simple_logging import eprint  # noqa: E402,F401
from homr.transformer.configs import default_config  # noqa: E402
from homr.transformer.vocabulary import EncodedSymbol  # noqa: E402

CLASES = 6  # fondo, plicas y silencios, cabezas, claves, pentagrama, otros
LADO = 320


class _Segnet:
    """Recibe los recuadros de la página; devuelve qué hay en cada punto."""

    def run(self, lote):
        gris = lote[:, 0].astype(np.uint8)  # los tres canales son iguales
        salida = np.zeros((len(gris), CLASES, LADO, LADO), np.uint8)
        for i, g in enumerate(gris):
            if int(g.max()) - int(g.min()) < 10:  # papel en blanco
                salida[i, 0] = 1
                continue
            r = _pedir("segnet", {"input": g})
            if r is None:
                self.falta = True
            else:
                m = r[0].reshape(LADO, LADO)
                for c in range(CLASES):
                    salida[i, c] = m == c
        return salida


class _Tromr:
    """Recibe la imagen de un pentagrama enderezado; devuelve sus símbolos."""

    def __init__(self):
        c = default_config
        self.voc = [{v: k for k, v in d.items()} for d in (
            c.rhythm_vocab, c.pitch_vocab, c.lift_vocab, c.articulation_vocab, c.slur_vocab, c.position_vocab)]

    def predict(self, imagen):
        r = _pedir("pentagrama", {"input": np.asarray(imagen, np.uint8)})
        if r is None:
            return []
        fichas, lugares = r[0].reshape(-1, 6), r[1].reshape(-1, 2)
        fuera = ("[BOS]", "[EOS]", "[PAD]")
        out = []
        for f, xy in zip(fichas, lugares):
            t = [self.voc[i][int(v)] for i, v in enumerate(f)]
            if any(x in fuera for x in t):
                continue
            out.append(EncodedSymbol(rhythm=t[0], pitch=t[1], lift=t[2], articulation=t[3], slur=t[4],
                                     position=t[5], coordinates=np.array(xy, np.float32)))
        return out


_seg = _Segnet()
inference_segnet._segnet_inference = _seg
staff_parsing_tromr.inference = _Tromr()

for _ruta in (number_recognition.model_path,):  # homr mira si el archivo existe
    if not os.path.exists(_ruta):
        try:
            os.makedirs(os.path.dirname(_ruta), exist_ok=True)
            open(_ruta, "wb").close()
        except OSError:
            pass

# ---------- pentagramas que homr no vio ----------
def _completar(staffs, lineas, foto=None):
    """homr a veces se salta un pentagrama entero, y con él se pierde un instrumento. Aquí se buscan
    cinco líneas parejas en los huecos donde cabría uno, siguiendo la forma de los vecinos."""
    if not staffs:
        return staffs
    ancho = max(s.max_x - s.min_x for s in staffs)
    buenos = sorted((s for s in staffs if s.max_x - s.min_x > 0.5 * ancho), key=lambda s: s.min_y)
    u = float(np.median([s.average_unit_size for s in buenos]))
    lin = (lineas > 0).astype(np.uint8)
    alto, largo = lin.shape
    gordas = cv2.dilate(lin, np.ones((3, 1), np.uint8))
    if foto is not None and foto.shape[:2] == lin.shape:  # a veces la red deja fuera una sola línea: se mira también la tinta
        gris = foto if foto.ndim == 2 else cv2.cvtColor(foto, cv2.COLOR_BGR2GRAY)
        tinta = cv2.adaptiveThreshold(gris, 1, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY_INV, int(4 * u) | 1, 10)
        tinta = cv2.dilate(tinta, np.ones((2, 1), np.uint8))
    else:
        tinta = None
    x0, x1 = int(np.median([s.min_x for s in buenos])), int(np.median([s.max_x for s in buenos]))
    xs = np.arange(max(0, x0), min(largo, x1), 3)
    if len(xs) < 50:
        return staffs
    medio = float(xs.mean())

    def curva(s):
        gx, gy = [p.x for p in s.grid], [p.y[2] for p in s.grid]
        # más allá de su orilla se sigue la inclinación general
        m = np.polyfit(gx, gy, 1)[0] if len(gx) > 5 else 0.0
        y = np.interp(xs, gx, gy)
        y = y + np.where(xs < gx[0], (xs - gx[0]) * m, 0) + np.where(xs > gx[-1], (xs - gx[-1]) * m, 0)
        return y, float(np.interp(medio, xs, y))

    hechos = [(s, *curva(s)) for s in buenos]
    nuevos = []
    for i in range(len(hechos) + 1):
        antes, luego = hechos[i - 1] if i else None, hechos[i] if i < len(hechos) else None
        a = antes[2] + 3.5 * u if antes else 0.0
        b = luego[2] - 3.5 * u if luego else float(alto)
        if not antes:
            a = max(a, b - 60 * u)
        if not luego:
            b = min(b, a + 60 * u)
        if b - a < 4 * u:
            continue
        ys = np.arange(int(a), int(b))
        d0 = antes[1] - antes[2] if antes else luego[1] - luego[2]
        d1 = luego[1] - luego[2] if luego else antes[1] - antes[2]
        t = np.clip((ys - (antes[2] if antes else a)) / max(1.0, (luego[2] if luego else b) - (antes[2] if antes else a)), 0, 1)
        filas = np.rint(ys[:, None] + d0[None] * (1 - t[:, None]) + d1[None] * t[:, None]).astype(int)
        dentro = (filas >= 0) & (filas < alto)
        hay = gordas[np.clip(filas, 0, alto - 1), xs[None]] * dentro
        perfil = hay.mean(1)
        red = perfil
        if tinta is not None:
            perfil = np.maximum(perfil, (tinta[np.clip(filas, 0, alto - 1), xs[None]] * dentro).mean(1))
        cand = []
        for uu in u * np.linspace(0.92, 1.08, 9):
            for k in range(int(4 * uu) + 1, len(ys)):
                r = [perfil[int(round(k - uu * j))] for j in range(5)]
                if min(r) < 0.4 or sum(r) < 2.75 or sorted(red[int(round(k - uu * j))] for j in range(5))[1] < 0.4:
                    continue
                entre = [perfil[int(round(k - uu * (j + 0.5)))] for j in range(4)]
                nota = sum(r) / 5 - sum(entre) / 4
                if nota > 0.35:
                    cand.append((nota, k, float(uu)))
        cand.sort(reverse=True)
        puestos = []
        for nota, k, uu in cand:
            c = k - 2 * uu
            if any(abs(c - q) < 7 * u for q in puestos):
                continue
            puestos.append(c)
            tt = float(t[int(round(c))])
            base = float(ys[0]) + c + d0 * (1 - tt) + d1 * tt
            # ajuste fino por tramos: en una foto las líneas no van del todo derechas
            corr = []
            for w in range(0, len(xs), 14):
                tr = slice(max(0, w - 14), w + 28)
                mejor = (-1.0, 0.0)
                for dy in np.arange(-0.45 * u, 0.46 * u, 0.5):
                    v = np.mean([lin[np.clip(np.rint(base[tr] + dy + uu * (j - 2)).astype(int), 0, alto - 1), xs[tr]].mean() for j in range(5)])
                    v -= 0.002 * abs(dy)
                    if v > mejor[0]:
                        mejor = (float(v), float(dy))
                corr.append(mejor[1] if mejor[0] > 0.25 else np.nan)
            corr = np.array(corr)
            corr = np.interp(np.arange(len(corr)), np.flatnonzero(~np.isnan(corr)), corr[~np.isnan(corr)]) if (~np.isnan(corr)).any() else np.zeros(len(corr))
            suave = np.array([np.median(corr[max(0, q - 1):q + 2]) for q in range(len(corr))])
            centro = base + np.interp(np.arange(len(xs)), np.arange(len(corr)) * 14 + 7, suave)
            pts = [StaffPoint(float(x), [float(np.interp(x, xs, centro)) + uu * (j - 2) for j in range(5)], 0.0)
                   for x in range(int(xs[0]) // 10 * 10, int(xs[-1]) + 1, 10)]
            nuevos.append(Staff(pts))
    if nuevos:
        eprint("Pentagramas recuperados:", len(nuevos))
    return sorted([*staffs, *nuevos], key=lambda s: s.min_y)


_detectar = hm.detect_staff


def _detectar_todos(debug, imagen, *resto):
    staffs = _detectar(debug, imagen, *resto)
    try:
        return _completar(staffs, imagen, debug.original_image)
    except Exception as e:  # es una ayuda: si falla, se sigue con lo que vio homr
        eprint("completar", e)
        return staffs


hm.detect_staff = _detectar_todos

_CONF = hm.ProcessingConfig(False, False, False, False, -1, False, False, False, False)


def _tresillos_falsos(voces, previos=None):
    """El lector confunde a veces tres corcheas unidas con un tresillo, y el compás queda corto. Si el largo
    del compás (por su medida y por lo que tocan los demás) cuadra al leerlas normales, se corrigen."""
    partes = []
    for v, voz in enumerate(voces):
        medida = None
        if previos and v < len(previos) and previos[v] and all(str(x).isdigit() for x in previos[v]):
            medida = Fraction(int(previos[v][0]), int(previos[v][1]))
        lista, ahora, fila = [], [], 0
        for i, s in enumerate(voz):
            if s.rhythm.startswith("timeSignature"):
                a, _, b = s.rhythm[13:].partition("/")
                medida = Fraction(int(a), int(b)) if a.isdigit() and b.isdigit() else None
            if s.rhythm == "newline" or "barline" in s.rhythm or "repeat" in s.rhythm:
                if any(voz[j].rhythm.startswith(("note", "rest", "measureRest")) for j in ahora):
                    lista.append((fila, ahora, medida))
                ahora = []
                if s.rhythm == "newline":
                    lista.append(None)
                    fila += 1
            else:
                ahora.append(i)
        partes.append(lista)
    def largo(simbolos):
        return max((triplet_restoration._get_length(m) for m in triplet_restoration._split_into_measures(simbolos)), default=Fraction(0))
    juntos = len({tuple(k for k, x in enumerate(p) if x is None) for p in partes}) == 1  # todas las voces con los mismos compases
    for v, lista in enumerate(partes):
        for k, x in enumerate(lista):
            if x is None:
                continue
            voz, (_, ids, medida) = voces[v], x
            if not any(voz[i].is_tuplet() for i in ids):
                continue
            L, votos = largo([voz[i] for i in ids]), Counter()
            if medida:
                votos[medida] += 1.5
            if juntos:
                for w, otra in enumerate(partes):
                    if w != v and otra[k] and not any(voces[w][i].is_tuplet() for i in otra[k][1]):
                        n = largo([voces[w][i] for i in otra[k][1]])
                        if n:
                            votos[n] += 1
            if not votos:
                continue
            meta = votos.most_common(1)[0][0]
            if L == meta or votos[L] >= votos[meta]:
                continue
            tres = [i for i in ids if voz[i].is_tuplet()]
            golpes = []  # las notas de un acorde van juntas
            for i in tres:
                if golpes and i - golpes[-1][-1] <= 2 and voz[i - 1].rhythm.startswith("chord"):
                    golpes[-1].append(i)
                else:
                    golpes.append([i])
            grupos = [[i for g in golpes[q:q + 3] for i in g] for q in range(0, len(golpes), 3)]
            pruebas = [grupos] + [[g for b, g in enumerate(grupos) if m >> b & 1] for m in sorted(range(1, 2 ** min(len(grupos), 6) - 1), key=lambda m: bin(m).count("1"))]
            for p in pruebas:
                cambian = {i for g in p for i in g}
                if largo([voz[i].remove_tuplet() if i in cambian else voz[i] for i in ids]) == meta:
                    for i in cambian:
                        voz[i] = voz[i].remove_tuplet()
                    break
    return voces


def _callados(voces):
    """Un silencio solo en su compás vale por todo el compás, aunque se haya leído de otro largo."""
    for voz in voces:
        ids = []
        for i, s in enumerate(voz + [EncodedSymbol("newline")]):
            if s.rhythm == "newline" or "barline" in s.rhythm or "repeat" in s.rhythm:
                suenan = [j for j in ids if voz[j].rhythm.startswith(("note", "rest", "measureRest"))]
                lados = [voz[j].position for j in suenan]
                if suenan and len(set(lados)) == len(lados) and all(voz[j].rhythm.startswith("rest") and not voz[j].rhythm.endswith("m") for j in suenan):
                    for j in suenan:
                        voz[j] = copy.copy(voz[j])
                        voz[j].rhythm, voz[j]._duration = "measureRest", None
                ids = []
            else:
                ids.append(i)
    return voces


def _tresillos_por_distancia(voces):
    """En letra muy chica, corchea y dos semicorcheas también se leen como tresillo. Las notas de un tresillo
    van a la misma distancia; en esas figuras la nota larga deja más espacio. Solo se corrige si se repite."""
    def cambia(s, n):
        s = copy.copy(s)
        s.rhythm, s._duration = s.rhythm.replace("_12", f"_{n}", 1), None
        return s
    for voz in voces:
        grupos, racha, golpes = [], [], []  # golpe: notas que suenan juntas
        def cerrar(sigue=None):
            if racha and len(racha) % 3 == 0:
                for q in range(0, len(racha), 3):
                    g = racha[q:q + 3]
                    xs = [voz[p[0]].image_coordinates for p in g]
                    n = racha[q + 3] if q + 3 < len(racha) else sigue
                    xs.append(voz[n[0]].image_coordinates if n else None)
                    if all(c is not None for c in xs[:3]):
                        d = [xs[1][0] - xs[0][0], xs[2][0] - xs[1][0], xs[3][0] - xs[2][0] if xs[3] is not None else None]
                        if min(d[0], d[1]) > 0:
                            grupos.append((g, d))
            racha.clear()
        junta = False
        for i, s in enumerate(voz):
            if s.rhythm == "chord":
                junta = True
                continue
            if s.rhythm.startswith(("note", "rest")):
                if junta and golpes:
                    golpes[-1].append(i)
                else:
                    if racha and voz[racha[-1][0]].rhythm == "note_12" and s.rhythm != "note_12":
                        cerrar([i])
                    golpes.append([i])
                    if s.rhythm == "note_12":
                        racha.append(golpes[-1])
            elif "barline" in s.rhythm or "repeat" in s.rhythm or s.rhythm == "newline":
                cerrar()
            junta = False
        cerrar()
        if len(grupos) < 6:
            continue
        def pasa(f):
            return sum(map(f, grupos)) >= 0.8 * len(grupos)
        if pasa(lambda g: g[1][0] > 1.25 * g[1][1]) and not pasa(lambda g: g[1][2] is None or g[1][2] > 1.25 * g[1][1]):
            valores = (8, 16, 16)
        elif pasa(lambda g: 0.8 < g[1][0] / g[1][1] < 1.25 and (g[1][2] is None or g[1][2] > 1.3 * g[1][1])):
            valores = (16, 16, 8)
        else:
            continue
        for g, _ in grupos:
            for golpe, n in zip(g, valores):
                for i in golpe:
                    voz[i] = cambia(voz[i], n)
    return voces


class Lectura:
    """Una página. Se llama a `avanzar` hasta que devuelve la partitura."""

    def __init__(self, ruta, compases=None):
        self.ruta = ruta
        self.compases = [tuple(c) if c else None for c in compases] if compases else None  # de la página anterior
        self.una = None
        self.grupos = None
        self.prep = {}
        self.fase = "pagina"

    def avanzar(self):
        pedidos.clear()
        try:
            r = self._leer()
        except Pendiente:
            r = None
        except hm.NoStaffDetectedError:
            if not pedidos:
                return {"error": "sin_pentagramas"}
            r = None
        if pedidos or r is None:
            return {"fase": self.fase, "faltan": len(pedidos)}
        return r

    def _leer(self):
        if self.una is None:
            self.fase = "pagina"
            _seg.falta = False
            # el primer paso solo junta los recuadros; el resto de homr corre cuando están listos
            original = hm.filter_predictions
            def alto(p, d):
                if _seg.falta:
                    raise Pendiente("segnet")
                return original(p, d)
            hm.filter_predictions = alto
            try:
                self.una = hm.detect_single_staffs(self.ruta, _CONF)
            finally:
                hm.filter_predictions = original
        s = self.una
        if self.grupos is None:
            self.fase = "sistemas"
            g = hm.group_staffs(s.predictions, s.staffs)
            self.grupos = [_igualar_orillas(f) for f in system_repair.repair_systems(s.debug, g)]
        self.fase = "notas"
        preparar = staff_parsing.prepare_staff_image
        def con_memoria(debug, i, staff, imagen, regions):
            if i not in self.prep:
                self.prep[i] = preparar(debug, i, staff, imagen, regions)
            a, b, c = self.prep[i]
            return a.copy(), b, c
        analizar = staff_parsing.parse_staff_image
        def ubicado(debug, i, staff, imagen, regions, config, a_foto):
            r = analizar(debug, i, staff, imagen, regions, config, a_foto)
            try:
                _acercar(r, staff, a_foto)
            except Exception as e:  # solo sirve para dibujar encima de la foto
                eprint("ubicar", e)
            return r
        staff_parsing.prepare_staff_image, staff_parsing.parse_staff_image = con_memoria, ubicado
        try:
            voces = staff_parsing.parse_staffs(s.debug, self.grupos, s.predictions.preprocessed,
                                               selected_staff=-1, config=default_config,
                                               page_to_input_image=s.to_input_image)
        finally:
            staff_parsing.prepare_staff_image, staff_parsing.parse_staff_image = preparar, analizar
        if pedidos:
            return None
        voces = _tresillos_por_distancia(_tresillos_falsos(_callados(voces), self.compases))
        xml = generate_xml(XmlGeneratorArguments(False, None, None), voces, "", self.compases)
        return {"xml": ET.tostring(xml, encoding="unicode"), "compases": json.dumps(last_time_signatures(xml)), "sistemas": self._sistemas(),
                # si los sistemas no se parecen entre sí, homr lee los pentagramas uno tras otro
                "sueltos": len(voces) == 1 and max(len(f.staffs) for f in self.grupos) > 1}

    def _sistemas(self):
        """Dónde está cada pentagrama en la foto (para pintarlo y para leer los nombres)."""
        a_foto = self.una.to_input_image
        out = []
        for fila in self.grupos:
            f = []
            for st in fila.staffs:
                paso = max(1, len(st.grid) // 12)
                pts = [p for p in st.grid[::paso]] + [st.grid[-1]]
                f.append({
                    "arriba": [list(map(float, a_foto((p.x, p.y[0])))) for p in pts],
                    "abajo": [list(map(float, a_foto((p.x, p.y[-1])))) for p in pts],
                    "doble": bool(st.is_grandstaff),
                    "unidad": float(st.average_unit_size),
                })
            out.append(f)
        return out

    # ---------- textos: nombres de instrumentos, título y tempo ----------
    def avanzar_textos(self):
        """Igual que `avanzar`, pero para leer las palabras impresas."""
        pedidos.clear()
        try:
            r = self._textos()
        except Pendiente:
            return {"fase": "textos", "faltan": len(pedidos)}
        return r

    def _textos(self):
        img = self.una.predictions.original
        n = max(len(f.staffs) for f in self.grupos)
        fila = next(f for f in self.grupos if len(f.staffs) == n)
        u = float(np.median([s.average_unit_size for s in fila.staffs]))
        x1 = int(min(s.min_x for s in fila.staffs) + 0.5 * u)
        y0 = int(max(0, min(s.min_y for s in fila.staffs) - 5 * u))
        y1 = int(min(img.shape[0], max(s.max_y for s in fila.staffs) + 5 * u))
        techo = int(max(1, min(min(p.y) for p in self.grupos[0].staffs[0].grid) + 2 * u))
        zonas = {}
        if x1 > 3 * u:
            zonas["margen"] = (img[y0:y1, :x1], 0, y0)
        if techo > 3 * u:
            zonas["arriba"] = (img[:techo], 0, 0)
        cajas = {}
        for z, (rec, dx, dy) in zonas.items():
            cajas[z] = _renglones(rec, u)
        if pedidos:
            raise Pendiente("renglones")
        leidos = {z: [(c, _texto(zonas[z][0], c)) for c in cs] for z, cs in cajas.items()}
        if pedidos:
            raise Pendiente("texto")
        centros = []
        for s in fila.staffs:
            p = s.grid[0]
            centros.append((float(min(p.y)) + float(max(p.y))) / 2 - y0)
        nombres, sin_leer = [[] for _ in fila.staffs], []  # sin_leer: nombres sin pentagrama de cinco líneas al lado
        for c, (t, conf) in leidos.get("margen", []):
            if conf < 0.5 or not any(ch.isalpha() for ch in t):
                continue
            cy = float(c[:, 1].mean())
            i = int(np.argmin([abs(cy - k) for k in centros]))
            alto = (max(fila.staffs[i].grid[0].y) - min(fila.staffs[i].grid[0].y)) / 2 + 4 * u
            if abs(cy - centros[i]) < alto:
                nombres[i].append((cy, float(c[:, 0].min()), t))
            else:
                sin_leer.append((cy, float(c[:, 0].min()), t))
        arriba = [{"t": t, "conf": conf, "x": float(c[:, 0].mean()) / img.shape[1], "y": float(c[:, 1].mean()) / techo,
                   "alto": float(np.linalg.norm(c[3] - c[0])) / u} for c, (t, conf) in leidos.get("arriba", []) if conf > 0.5]
        return {"nombres": [" ".join(t for _, _, t in sorted(ns)) for ns in nombres],
                "sin_leer": [t for _, _, t in sorted(sin_leer)], "arriba": arriba}


def _acercar(simbolos, staff, a_foto):
    """homr dice más o menos dónde está cada nota; aquí se lleva a la cabeza de nota que le toca,
    emparejando en orden los momentos leídos con las cabezas vistas en la foto."""
    if not simbolos:
        return
    p0, p1 = a_foto((0.0, 0.0)), a_foto((100.0, 0.0))
    u = float(staff.average_unit_size) * float(np.hypot(p1[0] - p0[0], p1[1] - p0[1])) / 100
    momentos, junta = [], False
    for s in simbolos:
        if s.rhythm.startswith("chord"):
            junta = True
            continue
        if not junta or not momentos:
            momentos.append([])
        momentos[-1].append(s)
        junta = False
    cabezas = []
    for n in staff.get_notes():
        x, y = n.center
        fila = staff.get_at(x)
        baja = bool(staff.is_grandstaff and fila is not None and len(fila.y) == 10 and y > (fila.y[4] + fila.y[5]) / 2)
        cabezas.append((*a_foto((x, y)), baja))
    for baja in ([False, True] if staff.is_grandstaff else [None]):
        grupos = [[s for s in m if s.rhythm.startswith("note") and s.image_coordinates is not None and s.pitch[:1] in SEMITONOS
                   and (baja is None or (s.position == "lower") == baja)] for m in momentos]
        grupos = [g for g in grupos if g]
        cs = sorted((float(x), float(y)) for x, y, b in cabezas if baja is None or b == baja)
        racimos = []
        for c in cs:
            if racimos and c[0] - racimos[-1][0][0] < 1.1 * u:
                racimos[-1].append(c)
            else:
                racimos.append([c])
        if not grupos or not racimos:
            continue
        gx = [float(np.median([s.image_coordinates[0] for s in g])) for g in grupos]
        rx = [float(np.mean([c[0] for c in r])) for r in racimos]
        n, m = len(gx), len(rx)
        D = np.zeros((n + 1, m + 1)); D[:, m] = np.arange(n, -1, -1) * 4.0; D[n, :] = np.arange(m, -1, -1) * 2.0
        def costo(i, j):
            return min(abs(gx[i] - rx[j]) / u / 3, 6.0) + 0.7 * abs(len(grupos[i]) - len(racimos[j]))
        for i in range(n - 1, -1, -1):
            for j in range(m - 1, -1, -1):
                D[i, j] = min(D[i + 1, j + 1] + costo(i, j), D[i + 1, j] + 4.0, D[i, j + 1] + 2.0)
        i = j = 0
        iguales = n == m and sum(len(g) != len(r) for g, r in zip(grupos, racimos)) <= n // 8
        while i < n and j < m:
            if iguales or D[i, j] == D[i + 1, j + 1] + costo(i, j):
                g = sorted(grupos[i], key=lambda s: _semitono(s.pitch))
                r = sorted(racimos[j], key=lambda c: -c[1])
                for k, s in enumerate(g):
                    q = r[min(len(r) - 1, k if len(g) <= len(r) else k * len(r) // len(g))]
                    s.image_coordinates = q
                i += 1
                j += 1
            elif D[i, j] == D[i + 1, j] + 4.0:
                i += 1
            else:
                j += 1


SEMITONOS = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}


def _semitono(p):
    return SEMITONOS[p[0]] + 12 * int(p[1:])


def _igualar_orillas(fila):
    """Los pentagramas de un sistema empiezan y acaban juntos. Si a uno le falta un pedazo
    (y con él la clave), se completa siguiendo la forma de su vecino."""
    if len(fila.staffs) < 2:
        return fila
    def medio(st, x):
        return float(np.interp(x, [p.x for p in st.grid], [float(np.mean(p.y)) for p in st.grid]))
    nuevos = []
    for i, s in enumerate(fila.staffs):
        otros = [o for j, o in enumerate(fila.staffs) if j != i]
        u, puntos = float(s.average_unit_size), list(s.grid)
        izq, der = min(otros, key=lambda o: o.min_x), max(otros, key=lambda o: o.max_x)
        a, b = s.grid[0], s.grid[-1]
        if a.x - izq.min_x > 3 * u and izq.max_x > a.x:
            xs = [p.x for p in izq.grid if p.x < a.x - 1]
            puntos = [StaffPoint(x, [y + medio(izq, x) - medio(izq, a.x) for y in a.y], a.angle) for x in xs] + puntos
        if der.max_x - b.x > 3 * u and der.min_x < b.x:
            xs = [p.x for p in der.grid if p.x > b.x + 1]
            puntos = puntos + [StaffPoint(x, [y + medio(der, x) - medio(der, b.x) for y in b.y], b.angle) for x in xs]
        if len(puntos) == len(s.grid):
            nuevos.append(s)
            continue
        n = Staff(puntos)
        n.symbols, n.is_grandstaff = s.symbols, s.is_grandstaff
        nuevos.append(n)
    return MultiStaff(nuevos, fila.connections, fila.certain)


def _renglones(img, u):
    """Rectángulos donde hay texto."""
    esc = float(np.clip(18.0 / u, 1.0, 2.0))
    h, w = img.shape[:2]
    H, W = [max(32, int(round(v * esc / 32)) * 32) for v in (h, w)]
    x = cv2.resize(img if img.ndim == 3 else cv2.cvtColor(img, cv2.COLOR_GRAY2BGR), (W, H)).astype(np.float32)
    x = ((x / 255 - 0.5) / 0.5).transpose(2, 0, 1)[None]
    r = _pedir("renglones", {"x": np.ascontiguousarray(x)})
    if r is None:
        return []
    mapa = np.asarray(r[0]).reshape(H, W)
    bn = cv2.dilate((mapa > 0.3).astype(np.uint8), np.ones((2, 2), np.uint8))
    out = []
    for c in cv2.findContours(bn, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)[0]:
        if len(c) < 4:
            continue
        (cx, cy), (a, b), ang = cv2.minAreaRect(c)
        if min(a, b) < 4:
            continue
        m = np.zeros((H, W), np.uint8)
        cv2.drawContours(m, [c], -1, 1, -1)
        if float(mapa[m > 0].mean()) < 0.5:
            continue
        crece = a * b * 1.6 / (2 * (a + b))
        p = cv2.boxPoints(((cx, cy), (a + 2 * crece, b + 2 * crece), ang)) * np.array([w / W, h / H])
        izq = sorted(p.tolist(), key=lambda q: q[0])  # arriba-izq, arriba-der, abajo-der, abajo-izq
        (tl, bl), (tr, br) = sorted(izq[:2], key=lambda q: q[1]), sorted(izq[2:], key=lambda q: q[1])
        out.append(np.array([tl, tr, br, bl], np.float32))
    return out


def _texto(img, c):
    """Lee un renglón. Devuelve (texto, confianza)."""
    an = max(np.linalg.norm(c[1] - c[0]), np.linalg.norm(c[2] - c[3]))
    al = max(np.linalg.norm(c[3] - c[0]), np.linalg.norm(c[2] - c[1]))
    if al < 3 or an < 3 or al > 2.5 * an:
        return "", 0.0
    W = int(np.clip(np.ceil(48 * an / al / 32) * 32, 64, 1600))
    util = min(W, int(round(48 * an / al)))
    M = cv2.getPerspectiveTransform(c, np.float32([[0, 0], [util, 0], [util, 48], [0, 48]]))
    base = img if img.ndim == 3 else cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
    x = cv2.warpPerspective(base, M, (util, 48), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE).astype(np.float32)
    x = ((x / 255 - 0.5) / 0.5).transpose(2, 0, 1)
    lleno = np.zeros((1, 3, 48, W), np.float32)
    lleno[0, :, :, :util] = x
    r = _pedir("texto", {"x": lleno})
    if r is None:
        return "", 0.0
    fichas, prob = np.asarray(r[0]).reshape(-1), np.asarray(r[1]).reshape(-1)
    t, ps, antes = [], [], 0
    for f, p in zip(fichas, prob):
        if f and f != antes:
            t.append(ALFABETO[int(f)]); ps.append(float(p))
        antes = f
    return "".join(t).strip(), (sum(ps) / len(ps) if ps else 0.0)


ALFABETO = {}


def fijar_alfabeto(pares):
    ALFABETO.update({int(i): c for i, c in pares})


def enderezar(ruta):
    """Si la foto está girada, la endereza mirando las líneas del pentagrama. Devuelve los grados."""
    img = cv2.imread(ruta)
    if img is None:
        return 0.0
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    e = 1400.0 / max(g.shape)
    if e < 1:
        g = cv2.resize(g, None, fx=e, fy=e, interpolation=cv2.INTER_AREA)
    bn = cv2.adaptiveThreshold(g, 255, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY_INV, 25, 12)
    ls = cv2.HoughLinesP(bn, 1, np.pi / 720, 160, minLineLength=int(0.16 * g.shape[1]), maxLineGap=6)
    if ls is None or len(ls) < 8:
        return 0.0
    ls = ls.reshape(-1, 4).astype(np.float32)
    ang = np.degrees(np.arctan2(ls[:, 3] - ls[:, 1], ls[:, 2] - ls[:, 0]))
    ang = (ang + 90) % 180 - 90
    largo = np.hypot(ls[:, 3] - ls[:, 1], ls[:, 2] - ls[:, 0])
    casi = np.abs(ang) < 30  # las líneas paradas son bordes de la hoja o de la mesa
    if casi.sum() < 8:
        return 0.0
    ls, ang, largo = ls[casi], ang[casi], largo[casi]
    # el ángulo que juntan más líneas (las de los pentagramas son muchas y paralelas)
    cubos = np.arange(-90, 90.5, 0.5)
    peso, _ = np.histogram(ang, bins=cubos, weights=largo)
    suave = np.convolve(peso, np.ones(9), "same")
    k = cubos[int(suave.argmax())] + 0.25
    cerca = np.abs(ang - k) < 3
    giro = float(np.average(ang[cerca], weights=largo[cerca]))
    if abs(giro) < 2.0:
        return 0.0
    h, w = img.shape[:2]
    M = cv2.getRotationMatrix2D((w / 2, h / 2), giro, 1)
    W, H = int(h * abs(M[0, 1]) + w * abs(M[0, 0])), int(h * abs(M[0, 0]) + w * abs(M[0, 1]))
    M[0, 2] += W / 2 - w / 2
    M[1, 2] += H / 2 - h / 2
    borde = tuple(int(v) for v in np.median(img.reshape(-1, 3)[::97], axis=0))
    cv2.imwrite(ruta, cv2.warpAffine(img, M, (W, H), flags=cv2.INTER_CUBIC, borderValue=borde), [cv2.IMWRITE_JPEG_QUALITY, 95])
    return giro


def fijar_formas(numeros):
    global FORMAS_NUMEROS
    FORMAS_NUMEROS = [tuple(f) for f in numeros]


def lista_pedidos():
    return json.dumps([{"clave": k, "modelo": m, "formas": {n: list(a.shape) for n, a in e.items()}}
                       for k, (m, e) in pedidos.items()])
