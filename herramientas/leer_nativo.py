"""Corre lector.py fuera del navegador, para medir aciertos con los mismos modelos comprimidos."""
import sys, os, json, numpy as np
import onnxruntime as ort
AQUI = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, AQUI)
from comprimir_modelos import descomprimir
MOD = os.environ.get("MODELOS", os.path.join(AQUI, "../docs/modelos"))
ses = {}
def sesion(n):
    if n not in ses:
        so = ort.SessionOptions(); so.intra_op_num_threads = int(os.environ.get("HILOS", "4"))
        ses[n] = ort.InferenceSession(descomprimir(b"".join(open(f"{MOD}/{a['nombre']}", "rb").read() for a in json.load(open(MOD+"/manifiesto.json"))["archivos"][n])), so, providers=["CPUExecutionProvider"])
    return ses[n]
def segnet(e):
    x = np.repeat(e["input"][None, None].astype(np.float32), 3, 1)
    return [sesion("segnet").run(None, {"input": x})[0][0].argmax(0).astype(np.uint8)]
def pentagrama(e):
    x = ((e["input"]/255 - .7931)/.1738).astype(np.float32)[None, None]
    ctx = sesion("encoder").run(None, {"input": x})[0]
    d = sesion("decoder"); f = [1, 0, 0, 0, 0]; cache = [np.zeros((1, 8, 0, 64), np.float32)]*32; T, A = [], []
    for s in range(608):
        o = d.run(None, {**{k: np.array([[v]], np.int64) for k, v in zip(["rhythms", "pitchs", "lifts", "articulations", "slurs"], f)},
                         "context": ctx if s == 0 else ctx[:, :1], "cache_len": np.array([s], np.int64), **{f"cache_in{i}": c for i, c in enumerate(cache)}})
        r, p, l, pos, a, sl = [int(o[i][0, -1].argmax()) for i in range(6)]
        cache = o[7:]
        if r == 2: break
        T.append([r, p, l, a, sl, pos]); A.append(np.asarray(o[6], np.float32).reshape(-1)[:2]); f = [r, p, l, a, sl]
    return [np.array(T, np.int32).reshape(-1, 6), np.array(A, np.float32).reshape(-1, 2)]
import json
ALF = json.load(open(os.path.join(MOD, "manifiesto.json")))["alfabeto"]
IDX = np.array([0]+[i for i, _ in ALF])
def texto(e):
    p = sesion("texto").run(None, e)[0][0][:, IDX]
    k = p.argmax(1); return [np.where(k > 0, IDX[k], 0).astype(np.int32), p.max(1).astype(np.float32)]
def ejecutar(m, e):
    if m == "texto": return texto(e)
    if m == "segnet": return segnet(e)
    if m == "pentagrama": return pentagrama(e)
    return sesion(m).run(None, e)
def leer(ruta):
    import lector
    lector.fijar_formas([s.shape[1:] for s in sesion("numeros").run(None, {"crops": np.zeros((1, 1, 80, 48), np.float32)})])
    lector.fijar_alfabeto(ALF)
    import shutil, tempfile
    tmp = tempfile.mktemp(suffix=".jpg"); import cv2; cv2.imwrite(tmp, cv2.imread(ruta), [cv2.IMWRITE_JPEG_QUALITY, 95])
    giro = lector.enderezar(tmp)
    L = lector.Lectura(tmp); res = None
    for _ in range(24):
        r = L.avanzar() if res is None else L.avanzar_textos()
        if "error" in r: return r, L
        if "xml" in r: res = r; continue
        if "nombres" in r: res["textos"] = r; res["giro"] = giro; return res, L
        for k, (m, e) in list(lector.pedidos.items()): lector.listos[k] = ejecutar(m, e)
    raise RuntimeError("no termina")
