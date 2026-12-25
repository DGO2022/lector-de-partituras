"""Parte los .lpm (carpeta de entrada) en archivos de menos de 24 MB y escribe modelos/manifiesto.json
Uso: python empacar_modelos.py carpeta_con_lpm"""
import os, json, glob, sys
AQUI = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, AQUI)
import numpy as np, onnxruntime as ort
from comprimir_modelos import descomprimir
E, M, MAX = sys.argv[1], os.path.join(AQUI, "../docs/modelos"), 24_000_000
s = ort.InferenceSession(descomprimir(open(E+"/numeros.lpm", "rb").read()))
formas = [list(x.shape[1:]) for x in s.run(None, {"crops": np.zeros((1, 1, 80, 48), np.float32)})]
for f in glob.glob(M+"/*.bin"): os.remove(f)
arch = {}
for f in sorted(glob.glob(E+"/*.lpm")):
    n = os.path.basename(f)[:-4]; b = open(f, "rb").read(); arch[n] = []
    for i in range(0, len(b), MAX):
        p = f"{n}-{i//MAX}.bin"; open(f"{M}/{p}", "wb").write(b[i:i+MAX]); arch[n].append({"nombre": p, "tam": len(b[i:i+MAX])})
json.dump({"archivos": arch, "formasNumeros": formas, "alfabeto": json.load(open(E+"/alfabeto.json"))}, open(M+"/manifiesto.json", "w"), ensure_ascii=False, separators=(",", ":")); print(json.dumps(arch))
