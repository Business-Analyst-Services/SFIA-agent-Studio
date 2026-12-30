"""Build data/output-formats.json from the mockups deck: python scripts/extract_output_formats.py Muster_Agent_Output_Mockups.pptx

Takes the shape of each output (what blocks it has, in what order, with which headings and columns)
and leaves the deck's made-up content behind. Needs python-pptx.
"""
import json, re, sys
from pathlib import Path
from pptx import Presentation

CALLOUT = {"E8F1FB": "NOTE", "FFF4D6": "WARNING", "FBE4E1": "CAUTION", "E4F4E8": "TIP"}
PILL = {"E3E8EC", "D7F0DD", "FCEFD0", "F8D9D6"}
PLACEHOLDER = re.compile(r"atlas|example co|\b(19|20)\d\d\b|\b[A-Z]{2,}-\w*\d|\b\d+ (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b", re.I)


def shapes(slide):
    """The shapes inside the mocked window's page, top to bottom: (x, y, w, h, fill, text, colour, bold, font)."""
    out = []
    for s in slide.shapes:
        x, y, w, h = (v / 12700 for v in (s.left, s.top, s.width, s.height))
        if s.is_placeholder or x < 120 or y < 130:
            continue
        try: fill = str(s.fill.fore_color.rgb) if s.fill.type == 1 else ""
        except (AttributeError, TypeError): fill = ""
        text = s.text_frame.text.strip() if s.has_text_frame else ""
        run = next((r for p in s.text_frame.paragraphs for r in p.runs), None) if text else None
        try: colour = str(run.font.color.rgb) if run else ""
        except AttributeError: colour = ""
        out.append((x, y, w, h, fill, text, colour, bool(run and run.font.bold), run.font.name if run else None))
    return sorted(out, key=lambda t: (round(t[1]), t[0]))


ACRONYMS = set("""ID SLA SLO SLI RAG FTE P95 P99 PII CI YTD MTD FY KPI CVE NPV ISO F1 IP RFT CFR RTO RPO AV DQ PR PRS URL FPR CVR CPC
L1 L2 TTL WAN PM CPU DB TCO PO AU NFR UAT CWE R A C I SFIA API KB HTTP""".split())


def sentence(s):
    """ROOT CAUSE -> root cause, keeping acronyms such as SLA."""
    return re.sub(r"[A-Z0-9]+", lambda m: m[0] if m[0] in ACRONYMS else m[0].lower(), s).strip()


cap = lambda s: s[:1].upper() + s[1:]


def blocks(slide):
    S = shapes(slide)
    meta, found = [], []  # found: (y, block)
    heads = [(y, h) for x, y, w, h, fill, *_ in S if fill == "F4F6F8" and w > 500]
    metas = [(y, h) for x, y, w, h, fill, *_ in S if fill == "F7F9FA" and w > 500]
    flows = [(y, h) for x, y, w, h, fill, *_ in S if fill == "FBFCFD"]
    inside = lambda y, bands: any(a - 1 <= y <= a + h for a, h in bands)
    pills = [(x, y) for x, y, w, h, fill, *_ in S if fill in PILL]
    for a, h in flows: found.append((a, "flow"))
    for a, h in heads:
        cells = [t for t in S if t[5] and t[7] and t[6] == "5B6C75" and a - 1 <= t[1] <= a + h]
        nexts = [b for b, _ in heads if b > a]
        end = min(nexts) if nexts else 1e9
        cols = []
        for x, _, _, _, _, text, *_ in sorted(cells):
            if PLACEHOLDER.search(text) or re.fullmatch(r"JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC", text): continue
            pill = any(abs(px - x) < 2 and a + 2 < py < end for px, py in pills)
            cols.append(cap(sentence(text)) + (" [status]" if pill else ""))
        if cols: found.append((a, "table: " + " | ".join(cols)))
    tiles = {}
    code = notes = badge = False
    for x, y, w, h, fill, text, colour, bold, font in S:
        if fill in CALLOUT and w > 500: found.append((y, "callout: " + CALLOUT[fill]))
        if fill in PILL and x > 580 and y < 137: badge = True
        if not text: continue
        if colour == "5B6C75" and inside(y, metas) and bold:
            meta += [m for part in re.split(r"\s{3,}", text) if (m := part.split(":")[0].strip()) and ":" in part and len(m) < 30 and not PLACEHOLDER.search(m)]
        elif colour == "1F5F7A" and bold and not PLACEHOLDER.search(text): found.append((y, "## " + text))
        elif colour == "5B6C75" and not bold and font == "Calibri" and any(o[6] == "0E7C86" and abs(o[0] - x) < 2 and 0 < o[1] - y < 16 for o in S): tiles.setdefault(round(y), []).append(text)
        elif font == "Courier New" and colour == "0E4D57": found.append((y, "gherkin"))
        elif font == "Courier New" and not code: code = True; found.append((y, "code"))
        elif " — " in text and colour in {"2B2B2B", "3B4A55", "E6EEF2", "FFFFFF", "1F2A30"} and len(text.split(" — ")[0]) < 60 and slide_kind(slide) == "Design":
            name = text.split(" — ")[0].strip()
            if not PLACEHOLDER.search(name): notes = True; found.append((y, "card: " + name))
        elif colour == "1F2A30" and font is None: found.append((y, "bullets"))
        elif colour == "1F2A30" and font == "Calibri" and w > 500 and x < 130: found.append((y, "text"))
    for y, t in tiles.items():
        t = [v for v in t if not PLACEHOLDER.search(v)]
        found.append((y, "tiles: " + " | ".join(t) if t else "tiles"))
    seq, cards = [], []
    for _, b in sorted(found, key=lambda t: t[0]):
        if b.startswith("card: "):
            if not cards: seq.append(cards)
            cards.append(b[6:])
        elif not seq or seq[-1] != b: seq.append(b)
    seq = ["board: " + " | ".join(b) if isinstance(b, list) else b for b in seq]
    return meta, badge, seq or (["code"] if slide_kind(slide) == "Code" else [])


def slide_kind(slide):
    for s in slide.shapes:
        if s.has_text_frame and "generated in" in s.text_frame.text:
            return s.text_frame.text.split("·")[-1].strip()
    return ""


def main(deck):
    out = {}
    for slide in Presentation(deck).slides:
        note = slide.notes_slide.notes_text_frame.text if slide.has_notes_slide else ""
        m = re.search(r"muster-id: (\S+)/\S+", note)
        if not m: continue
        title = slide.shapes.title.text_frame.text if slide.shapes.title else next(s.text_frame.text for s in slide.placeholders)
        meta, badge, seq = blocks(slide)
        out.setdefault(m[1], []).append({"name": title, "layout": slide_kind(slide), "badge": badge, "details": list(dict.fromkeys(meta)), "blocks": seq})
    path = Path(__file__).resolve().parent.parent / "data/output-formats.json"
    path.write_text("{\n" + ",\n".join(f"{json.dumps(a)}: [\n" + ",\n".join("  " + json.dumps(o, ensure_ascii=False) for o in v) + "\n]" for a, v in sorted(out.items())) + "\n}\n", encoding="utf-8")
    print(f"{sum(map(len, out.values()))} outputs for {len(out)} agents -> {path}")


if __name__ == "__main__":
    main(sys.argv[1])
