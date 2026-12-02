# 🌊 SurfTrack

> Suivre l'activité des surfeurs et leur exposition au milieu.

**🌐 Site en ligne : <https://surftrack.onrender.com>**
(hébergement gratuit : le premier chargement peut prendre jusqu'à une minute si le site était en veille)

Application web réalisée pour le sujet national de la **Nuit de l'Info 2020**, proposé par
**Surfrider Foundation Europe**.

Un tiers des surfeurs disent avoir déjà eu une otite, une gastro-entérite ou une irritation de la peau
après une session. Or l'Union européenne n'impose une surveillance des eaux de baignade qu'en été.
SurfTrack accompagne les surfeurs à chaque session et remonte à Surfrider les données dont l'association
a besoin pour demander une surveillance toute l'année.

## Ce que fait l'application

| Moment | Pour le surfeur | Pour Surfrider |
| --- | --- | --- |
| **Avant** | Houle, période, vent, marée, températures, pluie des 48 h, indice de surf et **état de l'eau du spot** | — |
| **Pendant** | Un chronomètre, rien à saisir | Heure de mise à l'eau et conditions météo |
| **Après** | Un debrief de 30 secondes au toucher | Durée, fréquentation, produits utilisés, déchets, qualité de l'eau |
| **Jours suivants** | « As-tu eu des symptômes ? » | Lien entre exposition et santé |
| **Toute l'année** | Statistiques, badges, carte bilan à partager | Tableau de bord, carte, graphique « symptômes après la pluie vs temps sec », export CSV |

- **État de l'eau participatif** : vert, orange ou rouge selon les signalements des 48 dernières heures et la pluie récente.
- **Hors ligne d'abord** : les sessions sont gardées sur le téléphone et envoyées dès que le réseau revient.
- **Installable** sur l'écran d'accueil du téléphone (PWA).

## Vie privée

Les symptômes sont des données de santé, donc :

- aucun nom, e-mail ni position GPS n'est envoyé : le pseudo reste sur le téléphone ;
- chaque appareil n'est identifié que par une empreinte anonyme ;
- le partage demande un **consentement explicite** (case non cochée par défaut) ;
- chaque utilisateur peut **exporter** ou **effacer** toutes ses données depuis l'onglet « Mon suivi ».

## Lancer le projet

Prérequis : **Python 3.8 ou plus récent**. Aucune autre installation n'est nécessaire.

```bash
python server.py
```

Puis ouvrir <http://localhost:8791>.

Options (variables d'environnement) :

- `PORT=8793` : changer le port (8791 par défaut) ;
- `HOST=0.0.0.0` : rendre l'app accessible depuis un téléphone sur le même Wi-Fi.

Pour la démonstration, le bouton **« Données de démo »** de l'onglet Surfrider génère 260 sessions
**fictives**. Ce ne sont pas des mesures réelles.

## Tests

```bash
python -m unittest test_api.py -v
```

11 tests automatiques : enregistrement, validation, anonymat, isolation entre appareils, suivi santé,
droit d'accès et d'effacement, état de l'eau, statistiques pluie/symptômes, export CSV, fichiers protégés.

## Technologies

- **Client** : HTML, CSS et JavaScript sans framework ; Chart.js et Leaflet (OpenStreetMap)
- **Météo et mer** : API [Open-Meteo](https://open-meteo.com/) (gratuite, sans clé)
- **Serveur** : Python, bibliothèque standard uniquement
- **Base de données** : SQLite

## Fichiers

| Fichier | Rôle |
| --- | --- |
| `index.html`, `styles.css`, `app.js` | L'application |
| `server.py` | Serveur et API REST |
| `test_api.py` | Tests automatiques |
| `sw.js`, `manifest.webmanifest`, `icon.svg` | Application installable et hors ligne |
