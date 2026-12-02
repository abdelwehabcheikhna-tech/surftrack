"""Tests de l'API SurfTrack.  Lancement :  python -m unittest test_api.py -v"""
import json
import os
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from datetime import date, timedelta

TMP = tempfile.mkdtemp()
os.environ["DB_PATH"] = os.path.join(TMP, "test.db")
import server  # noqa: E402  (après la configuration de l'environnement)


def session(sid, **kw):
    s = {"id": sid, "spotId": "biarritz-gp", "ville": "Biarritz", "spot": "Grande Plage", "date": date.today().isoformat(),
         "debut": "00:00", "fin": "00:30", "dureeMin": 30, "frequentation": {}, "produits": [],
         "dechets": {"niveau": "Aucun", "types": []}, "eau": [], "conditions": {"pluie48h": 0}, "sante": None}
    s.update(kw)
    return s


class ApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        server.init_db()
        cls.httpd = server.Server(("127.0.0.1", 0), server.Handler)
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()

    def setUp(self):
        with server.db() as con:
            con.execute("DELETE FROM sessions")

    def req(self, method, path, body=None, headers=None):
        data = None if body is None else json.dumps(body).encode()
        r = urllib.request.Request(self.base + path, data=data, method=method,
                                   headers={"Content-Type": "application/json", **(headers or {})})
        try:
            with urllib.request.urlopen(r) as resp:
                raw = resp.read().decode("utf-8-sig")
                return resp.status, (json.loads(raw) if "json" in resp.headers.get("Content-Type", "") else raw)
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"{}")

    A = {"X-Device-Id": "appareil-A"}
    B = {"X-Device-Id": "appareil-B"}

    def test_creation_et_lecture(self):
        st, r = self.req("POST", "/api/sessions", [session("s-0001"), session("s-0002")], self.A)
        self.assertEqual(st, 201)
        self.assertEqual(r["saved"], ["s-0001", "s-0002"])
        st, rows = self.req("GET", "/api/sessions")
        self.assertEqual(len(rows), 2)

    def test_aucune_donnee_personnelle_stockee(self):
        self.req("POST", "/api/sessions", session("s-0001", waterman="Léa", device="x", email="a@b.c"), self.A)
        _, rows = self.req("GET", "/api/sessions")
        s = rows[0]
        for champ in ("waterman", "device", "email"):
            self.assertNotIn(champ, s)
        self.assertNotIn("appareil-A", json.dumps(rows))
        self.assertEqual(len(s["contributeur"]), 10)

    def test_validation(self):
        self.assertEqual(self.req("POST", "/api/sessions", {"id": "x"}, self.A)[0], 400)
        self.assertEqual(self.req("POST", "/api/sessions", session("s-0001", date="hier"), self.A)[0], 400)
        self.assertEqual(self.req("POST", "/api/sessions", session("s-0001", dureeMin=5000), self.A)[0], 400)

    def test_un_appareil_ne_touche_pas_aux_sessions_des_autres(self):
        self.req("POST", "/api/sessions", session("s-0001"), self.A)
        self.assertEqual(self.req("PATCH", "/api/sessions/s-0001", {"sante": None}, self.B)[0], 403)
        self.assertEqual(self.req("DELETE", "/api/sessions/s-0001", headers=self.B)[0], 403)
        _, r = self.req("POST", "/api/sessions", session("s-0001", dureeMin=1), self.B)
        self.assertEqual(r["saved"], [])  # écrasement refusé

    def test_suivi_sante_par_son_auteur(self):
        self.req("POST", "/api/sessions", session("s-0001"), self.A)
        st, s = self.req("PATCH", "/api/sessions/s-0001", {"sante": {"symptomes": ["Otite"]}, "dureeMin": 999}, self.A)
        self.assertEqual(st, 200)
        self.assertEqual(s["sante"]["symptomes"], ["Otite"])
        self.assertEqual(s["dureeMin"], 30)  # champ non modifiable ignoré

    def test_droit_acces_et_effacement(self):
        self.req("POST", "/api/sessions", [session("s-0001"), session("s-0002")], self.A)
        self.req("POST", "/api/sessions", session("s-0003"), self.B)
        _, mine = self.req("GET", "/api/me", headers=self.A)
        self.assertEqual({s["id"] for s in mine}, {"s-0001", "s-0002"})
        _, r = self.req("DELETE", "/api/me", headers=self.A)
        self.assertEqual(r["deleted"], 2)
        _, rows = self.req("GET", "/api/sessions")
        self.assertEqual([s["id"] for s in rows], ["s-0003"])

    def test_etat_de_l_eau_par_spot(self):
        self.req("POST", "/api/sessions", [
            session("s-0001", eau=["Irisations (hydrocarbures)"]),
            session("s-0002", eau=["Eau trouble"], sante={"symptomes": ["Otite"]}),
            session("s-0003", date=(date.today() - timedelta(days=10)).isoformat(), eau=["Eau trouble"]),
        ], self.A)
        _, rep = self.req("GET", "/api/spots/reports?hours=48")
        r = rep["biarritz-gp"]
        self.assertEqual((r["sessions"], r["pollution"], r["grave"], r["symptomes"]), (2, 2, 1, 1))

    def test_stats_pluie_vs_symptomes(self):
        rows = [session(f"w-{i:04d}", conditions={"pluie48h": 12}, sante={"symptomes": ["Otite"] if i < 3 else []}) for i in range(4)]
        rows += [session(f"d-{i:04d}", conditions={"pluie48h": 0}, sante={"symptomes": ["Otite"] if i < 1 else []}) for i in range(4)]
        self.req("POST", "/api/sessions", rows, self.A)
        _, st = self.req("GET", "/api/stats")
        self.assertEqual(st["pluieVsSymptomes"]["apresPluie"], {"reponses": 4, "pctSymptomes": 75})
        self.assertEqual(st["pluieVsSymptomes"]["tempsSec"], {"reponses": 4, "pctSymptomes": 25})

    def test_export_csv(self):
        self.req("POST", "/api/sessions", session("s-0001", notes='dit "bonjour"; ok'), self.A)
        st, csv_text = self.req("GET", "/api/export.csv")
        self.assertEqual(st, 200)
        head = csv_text.splitlines()[0]
        self.assertIn("pluie_48h_mm", head)
        self.assertNotIn("waterman", head)

    def test_fichiers_prives_non_servis(self):
        for p in ("/server.py", "/test_api.py", "/surftrack.db", "/../server.py"):
            self.assertEqual(self.req("GET", p)[0], 404, p)

    def test_impossible_d_effacer_toute_la_base(self):
        # il n'y a plus de compte admin : aucune route ne vide la base
        self.req("POST", "/api/sessions", session("s-0001"), self.A)
        self.assertEqual(self.req("DELETE", "/api/sessions", headers=self.A)[0], 404)
        self.assertEqual(self.req("DELETE", "/api/sessions", headers={"X-Admin-Token": "secret-test"})[0], 404)
        _, rows = self.req("GET", "/api/sessions")
        self.assertEqual(len(rows), 1)


if __name__ == "__main__":
    unittest.main()
