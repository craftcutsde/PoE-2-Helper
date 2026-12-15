# PoE2 Helper

Overlay für **Path of Exile 2 (Patch 1.0)**, das dich schnell durch die Kampagne führt:
Route pro Akt, was in jeder Zone zu tun ist, dauerhafte Belohnungen (Passivpunkte, Spirit,
Resistenzen) und ob dein Level zur Zone passt.

## Installation

1. Unter **Releases** (oder Actions → letzter Build → Artifact) `PoE2-Helper-win64.zip` laden.
2. Entpacken, z. B. nach `C:\Tools\PoE2-Helper`.
3. `PoE2-Helper.exe` starten. Windows SmartScreen fragt evtl. nach: „Weitere Informationen“ → „Trotzdem ausführen“.

Das Spiel muss im Modus **Fenster-Vollbild (Windowed Fullscreen)** laufen, sonst liegt kein Overlay darüber.

## So funktioniert es

- Der Helper liest nur die Logdatei des Spiels (`logs\Client.txt`). Er greift nicht ins Spiel ein.
- **Route in Kapiteln:** die schnellste Reihenfolge durch alle 6 Akte, inklusive Rückwegen (z. B. dreimal Cemetery
  of the Eternals). Quellen: poe2way 1.0 (Akt 1–4), Exile UI 1.0 und pathofexile.gg (Akt 5–6).
  Akt 4 (Inseln) und Akt 6 (Träume) sind nicht linear: Erst wird die angefangene Insel fertig gemacht,
  dann kommt die nächste, deren Voraussetzungen erfüllt sind.
- Jeder Besuch einer Zone erledigt das nächste Kapitel dieser Zone. Wer anders herum spielt, bekommt keine
  falsche Warnung. Kapitel, die hinter deinem Fortschritt liegen und nie betreten wurden, stehen unter
  „⚠️ Kapitel übersprungen“.
- Schritte haben Symbole (⚔ Kampf, 💬 NPC, ◎ Wegpunkt/Portal, ★ Belohnung, ➜ Weg) und farbige Bosse,
  Belohnungen und Quest-Items. ▤ unten schaltet den Kompakt-Modus (nur die Schritte).
- **Belohnungen:** gelten als erledigt, wenn du sie abhakst oder das Log sie belegt („✓ aus Log“):
  - „You have received 2 Passive Skill Points“ wird der Quest zugeordnet, wenn es eindeutig ist
    (gleiche Zone, oder nur eine offene Passivpunkt-Quest im Akt, in deren Zone du warst).
  - Quest-Dialoge in Halls of the Dead.
  - Bosskämpfe im Log sind nur ein Hinweis („Kampf erkannt“).
- **XP-Anzeige:** volle XP, solange das Gebiet bis zu 3 + Level/16 über dir liegt. Bist du über dem
  Gebietslevel, sinkt die XP sofort (Community-Formel, wie Exile UI).
- **Erinnerungen** vor jedem Akt-Boss und bei Level 10/20/…/60 (Build mit Mobalytics vergleichen).
  Eigene Erinnerungen: in `settings.json` unter `"reminders": [{"level": 25, "text": "..."}]` oder `{"zone": "Keth", ...}`.
- **Auto-Ausblenden:** Wechselst du aus dem Spiel in ein anderes Programm, blendet sich das Overlay aus
  und kommt zurück, wenn das Spiel wieder vorne ist (abschaltbar unter ⚙).
- Ist das Spiel neuer als die Daten (z. B. 1.1), erscheint oben eine Warnung.
- Nur deine eigenen Charaktere werden angezeigt (seit dem 1.0-Release am 11.12.2026 gespielt).
- Das Gebiets-Level wird aus deinem Log genommen, sobald du die Zone betreten hast.

## Hotkeys

| Taste | Funktion |
|---|---|
| Strg+Alt+H | Overlay ein-/ausblenden |
| Strg+Alt+L | Klicks durchlassen an/aus (dann kannst du durch das Overlay hindurch klicken) |
| Strg+Alt+→ / ← | nächstes / vorheriges Kapitel ansehen |

Fenster verschieben: an der Titelleiste ziehen. Größe: am Rand ziehen. Position und Größe werden gespeichert.

## Log-Datei

Wird in allen Steam-Bibliotheken (libraryfolders.vdf) und an den üblichen Standalone-Pfaden automatisch gesucht. Sonst unter ⚙ → „Datei auswählen…“
die `Client.txt` im Ordner `Path of Exile 2\logs` wählen.

## Entwicklung

```
npm install
npm test
npm start            # Overlay lokal starten
npm run package:win  # Windows-Build nach dist/
```

Kampagnen-Daten: `data/campaign-1.0.json` (Zonennamen wie im englischen Client).
Einträge mit `"verified": false` sind nur durch eine Quelle belegt.
Route: `data/route-1.0.json`, erzeugt mit `python3 tools/make_route.py data/campaign-1.0.json data/route-1.0.json`.
Erinnerungen: `data/reminders.json`. Lizenzhinweise: `THIRD-PARTY-NOTICES.md`.
