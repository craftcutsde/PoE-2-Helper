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
- Beim Start wird das komplette Log gelesen: Charaktere, Level und die am weitesten erreichte Zone werden erkannt.
  Belohnungen in Zonen davor werden automatisch abgehakt. Häkchen kannst du jederzeit ändern; sie werden pro Charakter gespeichert.
- Nur deine eigenen Charaktere werden angezeigt: Fremde Spieler erscheinen zwar mit Level-ups im Log, aber nur vereinzelt.
  Gezeigt werden Charaktere, die seit dem 1.0-Release (11.12.2026) gespielt wurden.
- Danach folgt das Overlay live deinem Zonenwechsel.
- Die **Akt-Checkliste** zeigt alle wichtigen Belohnungen des aktuellen Akts. Als erledigt gilt automatisch, was in einer Zone liegt,
  in der du warst und die du schon hinter dir gelassen hast. In der Stadt siehst du direkt, was in diesem Akt noch offen ist.
- „Frühere Akte: evtl. verpasst“ listet offene Belohnungen aus vorherigen Akten.

Quests selbst stehen nicht im Log. Deshalb gilt: weiteste Zone = Fortschritt.

## Hotkeys

| Taste | Funktion |
|---|---|
| Strg+Alt+H | Overlay ein-/ausblenden |
| Strg+Alt+L | Klicks durchlassen an/aus (dann kannst du durch das Overlay hindurch klicken) |
| Strg+Alt+→ / ← | nächste / vorherige Zone ansehen |

Fenster verschieben: an der Titelleiste ziehen. Größe: am Rand ziehen. Position und Größe werden gespeichert.

## Log-Datei

Wird an den üblichen Steam- und Standalone-Pfaden automatisch gesucht. Sonst unter ⚙ → „Datei auswählen…“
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
