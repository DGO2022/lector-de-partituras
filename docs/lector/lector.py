"""Puente entre la página y homr (el lector de partituras).

homr corre aquí sin cambios. Lo único distinto es quién ejecuta los modelos: Python no
los corre, los pide. Cada vez que homr necesita un modelo, este módulo busca la respuesta
en `listos`; si no está, la anota en `pedidos`. La página ejecuta los pedidos (en paralelo,
con ONNX Runtime) y vuelve a llamar a `leer`. Cuando ya no hay pedidos, hay partitura.
"""
import hashlib
import json
import os
import sys
import types
import xml.etree.ElementTree as ET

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
from homr import number_recognition, staff_parsing, staff_parsing_tromr, system_repair  # noqa: E402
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

_CONF = hm.ProcessingConfig(False, False, False, False, -1, False, False, False, False)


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
        nombres = [[] for _ in fila.staffs]
        for c, (t, conf) in leidos.get("margen", []):
            if conf < 0.5 or not any(ch.isalpha() for ch in t):
                continue
            cy = float(c[:, 1].mean())
            i = int(np.argmin([abs(cy - k) for k in centros]))
            alto = (max(fila.staffs[i].grid[0].y) - min(fila.staffs[i].grid[0].y)) / 2 + 4 * u
            if abs(cy - centros[i]) < alto:
                nombres[i].append((cy, float(c[:, 0].min()), t))
        arriba = [{"t": t, "conf": conf, "x": float(c[:, 0].mean()) / img.shape[1], "y": float(c[:, 1].mean()) / techo,
                   "alto": float(np.linalg.norm(c[3] - c[0])) / u} for c, (t, conf) in leidos.get("arriba", []) if conf > 0.5]
        return {"nombres": [" ".join(t for _, _, t in sorted(ns)) for ns in nombres],
                "arriba": arriba}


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
