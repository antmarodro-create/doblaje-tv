#!/usr/bin/env python3
"""Descarga el guion (subtítulos en español) de los tráilers curados.

Fuente: pistas de YouTube vía yt-dlp (sin descarga de vídeo).
Preferencia: manuales es-ES/es/es-419 > automáticas es/es-419 > es-orig
(solo si el idioma original del vídeo es español).
Salida: src/worker/captions-data.js  →  export const CAPTIONS = { youtubeId: [...] }
"""
import json
import pathlib
import re
import sys
import urllib.request

import yt_dlp

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "src/worker/trailer-data.js"
OUT = ROOT / "src/worker/captions-data.js"

TS = re.compile(
    r"(\d+):(\d{2}):(\d{2})[.,](\d{3})\s*-->\s*(\d+):(\d{2}):(\d{2})[.,](\d{3})"
)
TAG = re.compile(r"<[^>]+>")
CUE = re.compile(
    r"((?:\d+:)?\d{2}:\d{2}[.,]\d{3}\s*-->\s*(?:\d+:)?\d{2}:\d{2}[.,]\d{3})[^\n]*\n((?:.(?!\n\n))*)",
    re.S,
)


def vtt_seconds(h, m, s, ms):
    return int(h) * 3600 + int(m) * 60 + int(s) + int(ms) / 1000.0


def parse_vtt(txt: str):
    cues = []
    for block in txt.replace("\r\n", "\n").split("\n\n"):
        block = block.strip()
        if not block or block.startswith("WEBVTT") or block.startswith("NOTE"):
            continue
        m = TS.search(block)
        if not m:
            continue
        t0 = vtt_seconds(*m.groups()[:4])
        t1 = vtt_seconds(*m.groups()[4:])
        lines = []
        for ln in block.split("\n")[1:]:
            ln = TAG.sub("", ln).strip()
            if not ln or ln.startswith("Kind:") or ln.startswith("Language:"):
                continue
            lines.append(ln)
        text = " ".join(lines).strip()
        if not text or text in ("[Música]", "[Music]", "♪"):
            continue
        d = t1 - t0
        if d <= 0:
            d = 2.0
        if cues and cues[-1]["text"] == text and t0 - (cues[-1]["t"] + cues[-1]["d"]) < 1.2:
            cues[-1]["d"] = round(t1 - cues[-1]["t"], 2)  # extiende el rol continuo
            continue
        cues.append({"t": round(t0, 2), "d": round(min(d, 30.0), 2), "text": text[:220]})
    # recorta excesos (tráilers largos / auto-subtítulos repetidos)
    if len(cues) > 200:
        cues = cues[:200]
    return cues


def pick_track(info):
    subs = info.get("subtitles") or {}
    autos = info.get("automatic_captions") or {}
    orig = str(info.get("language") or "")
    for lang in ("es-ES", "es", "es-419"):
        if lang in subs:
            return subs[lang]
    for lang in ("es", "es-419"):
        if lang in autos:
            return autos[lang]
    if orig.startswith("es") and "es-orig" in autos:
        return autos["es-orig"]
    if "es-orig" in autos and orig.startswith("es"):
        return autos["es-orig"]
    return None


def main():
    ids = re.findall(r"youtubeId:\s*'([^']+)'", SRC.read_text())
    print(f"{len(ids)} tráilers curados", flush=True)
    out = {}
    opts = {"quiet": True, "no_warnings": True, "skip_download": True, "noplaylist": True}
    for i, yid in enumerate(ids, 1):
        try:
            with yt_dlp.YoutubeDL(opts) as ydl:
                info = ydl.extract_info(f"https://www.youtube.com/watch?v={yid}", download=False)
            track = pick_track(info)
            if not track:
                print(f"[{i}/{len(ids)}] {yid} — sin subtítulos en español", flush=True)
                continue
            vtt = next((f for f in track if f.get("ext") == "vtt"), None) or track[0]
            raw = urllib.request.urlopen(vtt["url"], timeout=30).read().decode("utf-8", "ignore")
            cues = parse_vtt(raw)
            if cues:
                out[yid] = cues
            print(f"[{i}/{len(ids)}] {yid} — {len(cues)} líneas", flush=True)
        except Exception as e:  # noqa: BLE001 — seguimos con el resto
            print(f"[{i}/{len(ids)}] {yid} — ERROR {e}", file=sys.stderr, flush=True)
    header = (
        "// Guión de los tráilers: pistas de YouTube en español (es preferente).\n"
        "// Generado por `python3 scripts/fetch-captions.py` — no editar a mano.\n"
        "// Clave: youtubeId → [{ t, d, text }] en segundos.\n"
        "export const CAPTIONS = "
    )
    OUT.write_text(header + json.dumps(out, ensure_ascii=False, separators=(",", ":")) + ";\n")
    total = sum(len(v) for v in out.values())
    print(f"OK: {len(out)}/{len(ids)} con guion · {total} líneas · {OUT.stat().st_size} bytes", flush=True)


if __name__ == "__main__":
    main()
