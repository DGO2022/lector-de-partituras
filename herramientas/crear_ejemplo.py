"""Partitura de ejemplo: el «Himno a la alegría» de Beethoven (dominio público), arreglo propio
para flauta, clarinete en si bemol, violonchelo y piano. Escribe el MusicXML y su dibujo en SVG."""
import sys, verovio
from music21 import stream, note, chord, meter, key, clef, instrument, metadata, interval, tempo, layout, expressions, dynamics
sal = sys.argv[1]
def parte(nombre, comp, cl, ks=2, tr=None):
    p = stream.Part(); p.partName = nombre
    for i, c in enumerate(comp):
        m = stream.Measure(number=i+1)
        if i == 0: m.append(cl); m.append(key.KeySignature(ks)); m.append(meter.TimeSignature("4/4"))
        for x in c.split():
            q = {"w": 4, "h": 2, "q": 1, "e": .5, "p": 1.5, "t": 3}[x[-1]]; t = x[:-1]
            n = note.Rest() if t == "r" else chord.Chord(t.split("+")) if "+" in t else note.Note(t)
            n.quarterLength = q; m.append(n)
        p.append(m)
    return p
mel = ["F#5q F#5q G5q A5q", "A5q G5q F#5q E5q", "D5q D5q E5q F#5q", "F#5p E5e E5h", "F#5q F#5q G5q A5q", "A5q G5q F#5q E5q", "D5q D5q E5q F#5q", "E5p D5e D5h",
       "E5q E5q F#5q D5q", "E5q F#5e G5e F#5q D5q", "E5q F#5e G5e F#5q E5q", "D5q E5q A4h", "F#5q F#5q G5q A5q", "A5q G5q F#5q E5q", "D5q D5q E5q F#5q", "E5p D5e D5h"]
seg = ["D5q D5q E5q F#5q", "F#5q E5q D5q C#5q", "B4q B4q C#5q D5q", "D5p C#5e C#5h", "D5q D5q E5q F#5q", "F#5q E5q D5q C#5q", "B4q B4q C#5q D5q", "C#5p D5e D5h",
       "C#5q C#5q D5q D5q", "C#5q D5e E5e D5q D5q", "C#5q D5e E5e D5q C#5q", "B4q B4q A4h", "D5q D5q E5q F#5q", "F#5q E5q D5q C#5q", "B4q B4q C#5q D5q", "C#5p D5e D5h"]
baj = ["D3h A2h", "D3h A2h", "B2h F#2h", "A2q B2q C#3q A2q", "D3h A2h", "D3h A2h", "G2h F#2h", "A2h D3h", "A2w", "A2h D3h", "A2h D3q A2q", "G2q G#2q A2h", "D3h A2h", "D3h A2h", "G2h F#2h", "A2h D3h"]
der = ["rq F#4+A4q rq F#4+A4q", "rq G4+A4q rq G4+A4q", "rq F#4+B4q rq F#4+A4q", "rq E4+A4q E4+A4h", "rq F#4+A4q rq F#4+A4q", "rq G4+A4q rq G4+A4q", "rq D4+B4q rq D4+A4q", "E4+G4h D4+F#4h",
       "E4+A4e A4e E4+A4e A4e F#4+A4e A4e F#4+A4e A4e", "E4+A4e A4e E4+A4e A4e F#4+A4e A4e F#4+A4e A4e", "E4+A4e A4e E4+A4e A4e F#4+A4q E4+A4q", "D4+G4q D4+E4q C#4+E4h", "rq F#4+A4q rq F#4+A4q", "rq G4+A4q rq G4+A4q", "rq D4+B4q rq D4+A4q", "E4+G4h D4+F#4h"]
izq = ["D3h D3h", "A2h A2h", "B2h D3h", "A2h A2h", "D3h D3h", "A2h A2h", "G2h D3h", "A2h D2h", "A2w", "A2h D3h", "A2h D3q A2q", "G2q G#2q A2h", "D3h D3h", "A2h A2h", "G2h D3h", "A2h D2h"]
fl = parte("Flauta", mel, clef.TrebleClef()); cl = parte("Clarinete en Si♭", seg, clef.TrebleClef()); vc = parte("Violonchelo", baj, clef.BassClef())
cl = cl.transpose(interval.Interval("M2")) ; cl.partName = "Clarinete en Si♭"
s = stream.Score(); s.metadata = metadata.Metadata(); s.metadata.title = "Himno a la alegría"; s.metadata.composer = "L. van Beethoven"
fl.measure(1).insert(0, tempo.MetronomeMark(number=112, referent=note.Note(type="quarter"))); fl.measure(1).insert(0, dynamics.Dynamic("mf"))
rh = stream.PartStaff(parte("Piano", der, clef.TrebleClef()).elements); lh = stream.PartStaff(parte("Piano", izq, clef.BassClef()).elements); rh.partName = lh.partName = "Piano"
for p in (fl, cl, vc, rh, lh): s.insert(0, p)
s.insert(0, layout.StaffGroup([rh, lh], name="Piano", symbol="brace"))
s.write("musicxml", sal + ".musicxml")
tk = verovio.toolkit(); tk.setOptions({"pageWidth": 2100, "pageHeight": 2970, "scale": 28, "spacingStaff": 6, "footer": "none", "breaks": "auto", "pageMarginLeft": 130, "pageMarginRight": 110, "pageMarginTop": 90, "spacingSystem": 6})
tk.loadFile(sal + ".musicxml"); open(sal + ".svg", "w").write(tk.renderToSVG(1)); print(tk.getPageCount())
