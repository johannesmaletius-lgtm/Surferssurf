# Surfers Surf

Endless Runner auf der Welle im weichen Cartoon-Look: ausweichen, springen, durchtauchen, Münzen sammeln.

Spielen: https://johannesmaletius-lgtm.github.io/Surferssurf/

Surfers Surf ist jetzt vollständig dreidimensional. Der bisherige Link zur Startseite leitet
direkt auf die 3D-Version weiter, auch alte Links mit `?2d`. WebGL 2 ist erforderlich.
Münzen, gekaufte Bretter, Power-Ups und Canyon-Fortschritt bleiben im bisherigen Speicher erhalten.
Alte 2D-Rekorde bleiben gespeichert, werden aber nicht als 3D-Rekorde gewertet.

Auf dem Handy über „Zum Home-Bildschirm“ installierbar; die Web-App lädt zunächst aus dem Netz
und funktioniert nach einem vollständigen Start auch offline.

## Spiel

Echte 3D-Wellen, Licht und Kielwasser mit [Three.js](https://threejs.org/) (MIT-Lizenz):
https://johannesmaletius-lgtm.github.io/Surferssurf/3d/

- `3d/main.js` – das Spiel (Wasser-Shader, Inseln, Berge, Delfine, Möwen, Hindernisse)
- `3d/models/surfer.glb` – der Surfer als eigenes 3D-Modell (glTF mit Skelett, rund 40.000 Dreiecke): Gesicht mit großen
  Augen und Lidschlag, Haarsträhnen unter der Kappe, einzelne Finger und Zehen, Lycra-Shirt und Boardshorts mit Säumen,
  Falten, Kordel und Logos. Farbflächen sind als Geometrie geschnitten (keine Textur) und bleiben in jeder Auflösung scharf.
  Ansehen und alle Bewegungen ausprobieren: https://johannesmaletius-lgtm.github.io/Surferssurf/3d/surfer.html
- `3d/surfer.js` – lädt das Modell; Cartoon-Material (weiche Lichtstufen, farbige Schatten, warme Haut, Haar- und
  Augenglanz, helle Gegenlicht-Kante) mit feiner Kontur, deren Breite am Bildschirm hängt; dazu die Bewegung:
  Posen per IK, Federn für Gewicht und Nachschwingen (Körper, Arme, Kopf, Haare, Hosenbeine), Atmen, Umschauen,
  Blinzeln, Kurvenlage mit Überschwingen, Sprung mit Ausholen, Grab/Shaka, Landung in die Knie, Münz-Reaktion,
  Jubel beim Power-up und Sturz (wirbelt, taucht auf, winkt ab). `3d/rig.js` – das Skelett samt Hilfsknochen
  (Knie/Ellbogen knicken nicht ein, Haare, Hosensaum, Lider)
- `3d/tools/build-surfer.mjs` – baut das Modell aus weichen Grundformen (einmalig `npm i meshoptimizer` in `3d/tools`,
  dann `node build-surfer.mjs`; `STEP=0.008` für eine schnelle Vorschau, `TRIS=…` für mehr/weniger Dreiecke)
- `3d/shop.js` – Shop mit neun Brettern, Welten und Power-Up-Stufen. Canyon:
  Expedition für 800 Münzen, dann drei Aufgaben in der Tropeninsel
- `3d/track.js` – Streckenregeln ohne Grafik: Tempo, Maße, Muster und Abstände, Tagesstrecke. Gleicher Startwert ergibt
  dieselbe Strecke. Bei geänderten Mustern `TRACK_VERSION` erhöhen
- `spielstand.js` – stabiler Spielstand: prüft kaputte Werte und führt Münzen und Käufe mehrerer Tabs zusammen
- `3d/sound.js` – Ton per WebAudio (Meer, Wind, Musik, Effekte), aus dem 2D-Spiel übernommen
- `3d/vendor/three.min.js` – Three.js samt Zusatzmodulen in einer Datei, Lizenz in `3d/vendor/LICENSE-three.txt`
- `3d/tools/vendor-entry.js` – so wird die Vendor-Datei neu gebaut (Anleitung steht oben in der Datei)

Steuerung: Pfeiltasten/WASD oder Wischen – links/rechts ausweichen, hoch springen, runter ducken, Esc pausiert.
Wischen reagiert schon während der Bewegung; ein Sprung kurz vor der Landung wird gemerkt, Ducken in der Luft holt schnell runter.
Hindernisse: Felsen, Treibholz und Schildkröten (springen), Felsbögen und Holzstege (ducken), Seezeichen-Tonnen,
entgegenkommende Motorboote, pendelnde Haie (springen) und Sprungschanzen mit Münzbogen.
Welten (Auswahl im Startbildschirm): Tropeninsel am Mittag und am Abend, dazu der **Canyon** – rote Felswände mit
Gesteinsschichten, Wasserfälle, wackelige Hängebrücken (ducken!) und Tafelberge; im Fluss Treibholz statt Schildkröten.
Power-ups: Magnet, Schutzblase, Drachen.
Einstieg: Der erste Lauf übt nacheinander Ausweichen, Springen, Ducken und Schanze (später über „Einstieg nochmal üben“).
Tricks: in der Luft noch einmal springen. Wer zu spät dran ist, verliert die Serie; jeder dritte saubere Trick bringt 5 Münzen.
Tagesstrecke: jeden Tag eine feste Strecke mit gleicher Ausrüstung für alle. „Freunde herausfordern“ teilt einen Link
(`3d/?strecke=2026-12-23&v=1&ziel=500`), der genau diese Strecke mit dem eigenen Ergebnis als Ziel öffnet.
Münzen: geprägte Goldtaler mit Glanzstreif; eingesammelt hüpfen sie über den Kopf, blitzen auf und fliegen in den Zähler.
Ein Wisch wechselt genau eine Spur (zurückwischen geht ohne Absetzen).

Wasser und Fahrgefühl: helle, durchscheinende Wellenkämme, Flachwasser-Lichtreflexe,
bewegte Brandung und ein der Wasserfläche folgender Kontaktschatten. Die schmalere Kielwelle zeichnet
die gefahrene Linie nach, die Gischt richtet sich nach Tempo und Schräglage, ohne von der Bildrate abzuhängen.
Die Kamera bleibt ruhig, wenn die Systemeinstellung „Bewegung reduzieren“ aktiv ist.
Das Startmenü lässt das laufende 3D-Panorama sichtbar, anstatt es zu verdecken.

Flüssig auch auf älteren Geräten: Die Grafik stellt sich selbst ein (Stufe 2 mit Leuchten, 1 ohne, 0 zusätzlich mit
einfacheren Shadern und weniger Partikeln, dazu die Auflösung). Statische Teile sind zu wenigen Zeichenaufrufen
zusammengefasst, Shader werden beim Laden vorbereitet. `?q=0`, `?q=1` oder `?q=2` legt die Stufe fest.

Lokal testen: im Projektordner `python3 -m http.server` starten und `http://localhost:8000/3d/` öffnen
(Module laden nicht über `file://`).

## Tests

- `node --test tests/*.mjs` – Spielstand und Strecken: sucht für 150 Startwerte je Karte einen Weg mit Zeitpuffer (`SEEDS=1000` für mehr)
- `NODE_PATH="$(npm root -g)" node tests/browser.cjs [bildordner]` – spielt die 3D-Version im Browser (Rechner, Handy hoch und quer), braucht Playwright

## Test-Schalter

- `?test` – Testmodus mit eigenem Spielstand

- `?nofx` – WebGL-Nachbearbeitung aus
- `?fx` – Nachbearbeitung erzwingen, auch bei Software-Grafik
- `?nosave` – Spielstand wird nicht gespeichert
