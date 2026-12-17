"""Where each act code landed on a printed BS1: per page, the codes in the soins table and in the prothèses table."""
import json, re, sys
import fitz  # PyMuPDF

pages = []
for page in fitz.open(sys.argv[1]):
    soins, protheses = [], []
    for x0, y0, x1, y1, word, *_ in page.get_text("words"):
        if not re.fullmatch(r"DCH\d{6}|Cds?", word):
            continue
        y = (y0 + y1) / 2
        if 90 <= y <= 240:
            soins.append(word)
        elif 430 <= y <= 556:
            protheses.append(word)
    pages.append({"soins": soins, "protheses": protheses})
print(json.dumps(pages))
