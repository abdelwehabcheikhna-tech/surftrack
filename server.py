"""SurfTrack – backend (Nuit de l'Info 2020, sujet Surfrider).

Aucune dépendance : Python 3.8+ (bibliothèque standard + SQLite).
Sert l'application web (PWA) ET une API REST qui centralise les sessions
de tous les surfeurs pour Surfrider.

Lancement :  python server.py            (port 8791 par défaut)
             PORT=9000 python server.py
Tests     :  python -m unittest test_api.py

Vie privée (données de santé) :
  * aucun nom, e-mail ni position GPS n'est stocké : le pseudo reste sur le téléphone ;
  * chaque appareil a un identifiant aléatoire (X-Device-Id) qui n'est jamais renvoyé ;
    seul un « contributeur » = empreinte SHA-256 tronquée apparaît dans les données ;
  * droit d'accès (GET /api/me) et d'effacement (DELETE /api/me).

API
  GET    /api/health                        -> {"ok": true}
  GET    /api/sessions?spot=&days=&limit=   -> sessions de tous les contributeurs
  POST   /api/sessions                      -> upsert d'1 session ou d'une liste
  PATCH  /api/sessions/<id>                 -> met à jour "sante" / "notes" (auteur seulement)
  DELETE /api/sessions/<id>                 -> supprime une session (auteur seulement)
  GET    /api/me        (X-Device-Id)       -> mes sessions (droit d'accès)
  DELETE /api/me        (X-Device-Id)       -> efface toutes mes données (droit à l'oubli)
  GET    /api/spots/reports?hours=48        -> signalements récents par spot (état de l'eau)
  GET    /api/stats                         -> indicateurs agrégés (dont symptômes avec/sans pluie)
  GET    /api/export.csv?spot=&days=        -> export CSV pour Surfrider"""
import csv
import hashlib
import io
import json
import os
import sqlite3
import time
from datetime import date, datetime, timedelta
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

ROOT = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.environ.get("DB_PATH", os.path.join(ROOT, "surftrack.db"))
PORT = int(os.environ.get("PORT", "8791"))
HOST = os.environ.get("HOST", "127.0.0.1")  # HOST=0.0.0.0 pour tester depuis un téléphone du même Wi-Fi
MAX_BODY = 5 * 1024 * 1024
STATIC = {"/", "/index.html", "/app.js", "/styles.css", "/sw.js", "/manifest.webmanifest", "/icon.svg"}
RAIN_MM = 5  # seuil « après la pluie » (cumul 48 h)

# Champs acceptés pour une session (le reste, dont tout nom, est ignoré).
FIELDS = {
    "id", "ville", "spot", "spotId", "lat", "lon", "sport", "date", "debut", "fin", "dureeMin",
    "frequentation", "produits", "dechets", "eau", "notes", "conditions", "sante", "demo", "contributeur", "createdAt",
}
PATCHABLE = {"sante", "notes"}
SEVERE = {"Irisations (hydrocarbures)", "Rejet / émissaire actif"}


def contributor(device):
    return hashlib.sha256(("surftrack:" + device).encode()).hexdigest()[:10] if device else "anonyme"


def db():
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    return con


def init_db():
    with db() as con:
        con.execute(
            """CREATE TABLE IF NOT EXISTS sessions (
                 id         TEXT PRIMARY KEY,
                 device     TEXT,
                 spot_id    TEXT,
                 date       TEXT NOT NULL,
                 data       TEXT NOT NULL,
                 updated_at REAL NOT NULL
               )"""
        )
        con.execute("CREATE INDEX IF NOT EXISTS idx_sessions_date ON sessions(date)")
        con.execute("CREATE INDEX IF NOT EXISTS idx_sessions_spot ON sessions(spot_id)")
        con.execute("CREATE INDEX IF NOT EXISTS idx_sessions_device ON sessions(device)")


def clean(s, device):
    """Valide et normalise une session reçue. Lève ValueError si invalide."""
    if not isinstance(s, dict):
        raise ValueError("session invalide")
    demo = s.get("demo") is True
    s = {k: v for k, v in s.items() if k in FIELDS}
    sid = s.get("id")
    if not isinstance(sid, str) or not (4 <= len(sid) <= 64):
        raise ValueError("id manquant")
    try:
        date.fromisoformat(str(s.get("date")))
    except ValueError:
        raise ValueError("date invalide (AAAA-MM-JJ)")
    d = s.get("dureeMin")
    if not isinstance(d, (int, float)) or not (0 <= d <= 24 * 60):
        raise ValueError("dureeMin invalide")
    if isinstance(s.get("notes"), str):
        s["notes"] = s["notes"][:1000]
    # identité : uniquement une empreinte de l'appareil (les données de démo peuvent simuler plusieurs contributeurs)
    if not (demo and isinstance(s.get("contributeur"), str)):
        s["contributeur"] = contributor(device)
    s["contributeur"] = s["contributeur"][:16]
    return s


def query_sessions(params, device=None):
    sql, args = "SELECT data FROM sessions WHERE 1=1", []
    if device is not None:
        sql += " AND device = ?"
        args.append(device)
    spot = params.get("spot", [""])[0]
    if spot:
        sql += " AND spot_id = ?"
        args.append(spot)
    days = params.get("days", ["0"])[0]
    if days.isdigit() and int(days) > 0:
        sql += " AND date >= ?"
        args.append((date.today() - timedelta(days=int(days))).isoformat())
    limit = params.get("limit", ["20000"])[0]
    sql += " ORDER BY date DESC LIMIT ?"
    args.append(int(limit) if limit.isdigit() else 20000)
    with db() as con:
        return [json.loads(r["data"]) for r in con.execute(sql, args)]


def is_summer(iso):
    return 6 <= int(iso[5:7]) <= 9


def rain48(s):
    v = (s.get("conditions") or {}).get("pluie48h")
    return v if isinstance(v, (int, float)) else None


def stats(rows):
    n = len(rows)
    hors = [r for r in rows if not is_summer(r["date"])]
    health = [r for r in rows if r.get("sante")]
    sick = [r for r in health if r["sante"].get("symptomes")]
    polluted = [r for r in rows if (r.get("dechets") or {}).get("niveau", "Aucun") != "Aucun" or r.get("eau")]
    pct = lambda a, b: round(100 * a / b) if b else None

    def rate(group):
        g = [r for r in health if group(r)]
        return {"reponses": len(g), "pctSymptomes": pct(sum(1 for r in g if r["sante"].get("symptomes")), len(g))}

    return {
        "sessions": n,
        "contributeurs": len({r.get("contributeur") for r in rows}),
        "heures": round(sum(r["dureeMin"] for r in rows) / 60, 1),
        "heuresHorsSaison": round(sum(r["dureeMin"] for r in hors) / 60, 1),
        "pctHorsSaison": pct(len(hors), n),
        "pctPollution": pct(len(polluted), n),
        "pctSymptomes": pct(len(sick), len(health)),
        "pluieVsSymptomes": {
            "seuilMm": RAIN_MM,
            "apresPluie": rate(lambda r: (rain48(r) or 0) >= RAIN_MM),
            "tempsSec": rate(lambda r: rain48(r) is not None and rain48(r) < RAIN_MM),
        },
    }


def spot_reports(hours):
    """Signalements des dernières `hours` heures, par spot : alimente l'« état de l'eau »."""
    since = datetime.now() - timedelta(hours=hours)
    rows = query_sessions({"days": [str(hours // 24 + 1)]})
    out = {}
    for s in rows:
        try:
            end = datetime.fromisoformat(f"{s['date']}T{s.get('fin') or '23:59'}")
        except ValueError:
            continue
        if end < since or s.get("demo"):
            continue
        r = out.setdefault(s.get("spotId"), {"sessions": 0, "pollution": 0, "grave": 0, "dechetsBeaucoup": 0, "symptomes": 0})
        r["sessions"] += 1
        eau = s.get("eau") or []
        if eau:
            r["pollution"] += 1
        if SEVERE & set(eau):
            r["grave"] += 1
        if (s.get("dechets") or {}).get("niveau") == "Beaucoup":
            r["dechetsBeaucoup"] += 1
        if (s.get("sante") or {}).get("symptomes"):
            r["symptomes"] += 1
    return out


CSV_PRODUITS = ["Crème solaire", "Parfum / Déodorant", "Crème hydratante", "Maquillage", "Essence",
                "Cigarette", "Engrais / pesticides", "Peintures", "Autre"]


def to_csv(rows):
    out = io.StringIO()
    w = csv.writer(out, delimiter=";")
    w.writerow(["date", "ville", "spot", "contributeur", "sport", "debut", "fin", "duree_hhmm", "baigneurs",
                "pratiquants", "bateaux_peche", "bateaux_loisir", "bateaux_voile",
                *["produit_" + p for p in CSV_PRODUITS], "dechets_niveau", "dechets_types", "eau_observations",
                "houle_m", "periode_s", "vent_kmh", "temp_eau", "pluie_48h_mm", "symptomes", "notes"])
    for s in rows:
        f = s.get("frequentation") or {}
        c = s.get("conditions") or {}
        d = s.get("dechets") or {}
        m = int(s["dureeMin"])
        w.writerow([s["date"], s.get("ville"), s.get("spot"), s.get("contributeur"), s.get("sport"), s.get("debut"),
                    s.get("fin"), f"{m // 60:02d}:{m % 60:02d}", f.get("baigneurs"), f.get("pratiquants"),
                    f.get("peche"), f.get("loisir"), f.get("voile"),
                    *[1 if p in (s.get("produits") or []) else 0 for p in CSV_PRODUITS],
                    d.get("niveau"), " | ".join(d.get("types") or []), " | ".join(s.get("eau") or []),
                    c.get("waveHeight"), c.get("wavePeriod"), c.get("windSpeed"), c.get("waterTemp"), c.get("pluie48h"),
                    (" | ".join(s["sante"]["symptomes"]) or "aucun") if s.get("sante") else "non renseigné",
                    s.get("notes", "")])
    return "﻿" + out.getvalue()


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map,
                      ".webmanifest": "application/manifest+json", ".js": "text/javascript", ".svg": "image/svg+xml"}

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    # ---------- utilitaires
    def send_json(self, obj, status=200):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def error(self, status, msg):
        self.send_json({"error": msg}, status)

    def read_json(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > MAX_BODY:
            raise ValueError("corps trop volumineux")
        return json.loads(self.rfile.read(n) or b"null")

    def device(self):
        return (self.headers.get("X-Device-Id") or "")[:64]

    def route(self):
        u = urlparse(self.path)
        return u.path.rstrip("/") or "/", parse_qs(u.query)

    def end_headers(self):
        if not self.path.startswith("/api/"):
            # fichiers de l'app : le navigateur revérifie à chaque fois (réponse 304 si inchangé),
            # pour que les utilisateurs reçoivent toujours la dernière version
            self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        super().end_headers()

    # ---------- GET
    def do_GET(self):
        path, q = self.route()
        if path == "/api/health":
            return self.send_json({"ok": True})
        if path == "/api/sessions":
            return self.send_json(query_sessions(q))
        if path == "/api/me":
            if not self.device():
                return self.error(400, "en-tête X-Device-Id requis")
            return self.send_json(query_sessions({}, device=self.device()))
        if path == "/api/spots/reports":
            h = q.get("hours", ["48"])[0]
            return self.send_json(spot_reports(min(int(h), 24 * 14) if h.isdigit() else 48))
        if path == "/api/stats":
            return self.send_json(stats(query_sessions(q)))
        if path == "/api/export.csv":
            body = to_csv(query_sessions(q)).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/csv; charset=utf-8")
            self.send_header("Content-Disposition", f'attachment; filename="surftrack-{date.today()}.csv"')
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            return self.wfile.write(body)
        if path.startswith("/api/"):
            return self.error(404, "route inconnue")
        if path not in STATIC:  # on ne sert que les fichiers de l'app (pas la base ni le code serveur)
            return self.error(404, "introuvable")
        return super().do_GET()

    # ---------- POST : upsert d'une ou plusieurs sessions
    def do_POST(self):
        path, _ = self.route()
        if path != "/api/sessions":
            return self.error(404, "route inconnue")
        device = self.device()
        try:
            payload = self.read_json()
            items = payload if isinstance(payload, list) else [payload]
            if len(items) > 2000:
                raise ValueError("2000 sessions maximum par envoi")
            rows = [clean(s, device) for s in items]
        except (ValueError, json.JSONDecodeError) as e:
            return self.error(400, str(e))
        now, saved = time.time(), []
        with db() as con:
            for s in rows:
                existing = con.execute("SELECT device FROM sessions WHERE id = ?", (s["id"],)).fetchone()
                if existing and existing["device"] and existing["device"] != device:
                    continue  # on n'écrase pas la session d'un autre appareil
                con.execute(
                    "INSERT OR REPLACE INTO sessions(id, device, spot_id, date, data, updated_at) VALUES (?,?,?,?,?,?)",
                    (s["id"], device, s.get("spotId"), s["date"], json.dumps(s, ensure_ascii=False), now),
                )
                saved.append(s["id"])
        self.send_json({"saved": saved}, 201)

    # ---------- PATCH : ex. réponse au suivi santé
    def do_PATCH(self):
        path, _ = self.route()
        if not path.startswith("/api/sessions/"):
            return self.error(404, "route inconnue")
        sid = path.rsplit("/", 1)[1]
        try:
            patch = self.read_json()
            if not isinstance(patch, dict):
                raise ValueError("objet attendu")
        except (ValueError, json.JSONDecodeError) as e:
            return self.error(400, str(e))
        with db() as con:
            row = con.execute("SELECT device, data FROM sessions WHERE id = ?", (sid,)).fetchone()
            if not row:
                return self.error(404, "session inconnue")
            if row["device"] and row["device"] != self.device():
                return self.error(403, "session d'un autre appareil")
            data = json.loads(row["data"])
            data.update({k: v for k, v in patch.items() if k in PATCHABLE})
            con.execute("UPDATE sessions SET data = ?, updated_at = ? WHERE id = ?",
                        (json.dumps(data, ensure_ascii=False), time.time(), sid))
        self.send_json(data)

    # ---------- DELETE
    def do_DELETE(self):
        path, _ = self.route()
        if path == "/api/me":
            if not self.device():
                return self.error(400, "en-tête X-Device-Id requis")
            with db() as con:
                n = con.execute("DELETE FROM sessions WHERE device = ?", (self.device(),)).rowcount
            return self.send_json({"deleted": n})
        if path.startswith("/api/sessions/"):
            sid = path.rsplit("/", 1)[1]
            with db() as con:
                row = con.execute("SELECT device FROM sessions WHERE id = ?", (sid,)).fetchone()
                if not row:
                    return self.error(404, "session inconnue")
                if row["device"] and row["device"] != self.device():
                    return self.error(403, "session d'un autre appareil")
                con.execute("DELETE FROM sessions WHERE id = ?", (sid,))
            return self.send_json({"deleted": 1})
        return self.error(404, "route inconnue")

    def log_message(self, fmt, *args):
        if self.path.startswith("/api/"):
            super().log_message(fmt, *args)


def scrub_legacy_names():
    """Retire les noms éventuellement stockés par une ancienne version (champ « waterman »)."""
    with db() as con:
        for r in con.execute("SELECT id, device, data FROM sessions WHERE data LIKE '%\"waterman\"%'").fetchall():
            d = json.loads(r["data"])
            d.pop("waterman", None)
            d.setdefault("contributeur", contributor(r["device"] or ""))
            con.execute("UPDATE sessions SET data = ? WHERE id = ?", (json.dumps(d, ensure_ascii=False), r["id"]))


class Server(ThreadingHTTPServer):
    # Sous Windows, SO_REUSEADDR laisse plusieurs serveurs écouter le même port en même temps :
    # les requêtes partent alors au hasard vers l'un ou l'autre. On l'interdit.
    allow_reuse_address = os.name != "nt"


if __name__ == "__main__":
    init_db()
    scrub_legacy_names()
    try:
        httpd = Server((HOST, PORT), Handler)
    except OSError:
        raise SystemExit(f"Le port {PORT} est déjà utilisé : SurfTrack tourne sans doute déjà dans un autre terminal.")
    print(f"SurfTrack : http://localhost:{PORT}  (base : {DB_PATH})", flush=True)
    httpd.serve_forever()
