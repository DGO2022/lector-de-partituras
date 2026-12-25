"""Comprime los modelos de homr para la web: cada tabla de pesos grande pasa de 32 a 8 bits
(una escala por canal). El navegador los vuelve a 32 bits antes de usarlos, así que el
modelo que corre es el mismo, con los pesos redondeados.

Formato .lpm:  b"LPM1" + uint32 largo del índice + índice JSON + bytes
El índice lleva el tamaño del .onnx original y una lista de trozos en orden:
  ["c", n]                 copiar n bytes tal cual
  ["q", canales, porCanal] canales×float32 (escalas) + canales×porCanal×int8
"""
import sys, json, struct, os
import numpy as np, onnx

def comprimir(ruta, minimo=4096):
    m = onnx.load(ruta); crudo = m.SerializeToString()
    trozos, datos, pos = [], [], 0
    tens = [t for t in m.graph.initializer if t.data_type == 1 and t.raw_data and len(t.raw_data) >= minimo*4]
    donde = []
    desde = 0
    for t in tens:  # los initializers se guardan en el mismo orden
        i = crudo.find(t.raw_data, desde); assert i >= 0, t.name
        donde.append((i, t)); desde = i + len(t.raw_data)
    for i, t in donde:
        if i > pos: trozos.append(["c", i-pos]); datos.append(crudo[pos:i])
        a = np.frombuffer(t.raw_data, np.float32).reshape(t.dims)
        eje0 = a.reshape(a.shape[0], -1) if a.ndim > 1 else a.reshape(1, -1)
        esc = np.abs(eje0).max(1) / 127; esc[esc == 0] = 1
        q = np.clip(np.round(eje0/esc[:, None]), -127, 127).astype(np.int8)
        trozos.append(["q", int(q.shape[0]), int(q.shape[1])])
        datos.append(esc.astype(np.float32).tobytes()); datos.append(q.tobytes())
        pos = i + len(t.raw_data)
    if pos < len(crudo): trozos.append(["c", len(crudo)-pos]); datos.append(crudo[pos:])
    ind = json.dumps({"tam": len(crudo), "trozos": trozos}, separators=(",", ":")).encode()
    return b"LPM1" + struct.pack("<I", len(ind)) + ind + b"".join(datos)

def descomprimir(b):
    n = struct.unpack("<I", b[4:8])[0]; ind = json.loads(b[8:8+n]); p = 8+n; sal = []
    for t in ind["trozos"]:
        if t[0] == "c": sal.append(b[p:p+t[1]]); p += t[1]
        else:
            c, k = t[1], t[2]
            e = np.frombuffer(b, np.float32, c, p); p += 4*c
            q = np.frombuffer(b, np.int8, c*k, p).reshape(c, k); p += c*k
            sal.append((q*e[:, None]).astype(np.float32).tobytes())
    r = b"".join(sal); assert len(r) == ind["tam"]
    return r

if __name__ == "__main__":
    ent, sal = sys.argv[1:3]
    b = comprimir(ent); open(sal, "wb").write(b)
    print(os.path.basename(sal), round(os.path.getsize(ent)/1e6, 1), "->", round(len(b)/1e6, 1), "MB")
