# opencode-usage

Lokales Dashboard für die Token-Nutzung von [OpenCode](https://opencode.ai) –
eine Single-User-Version von
[opencode.ai/de/data](https://opencode.ai/de/data/), die lokal auf deiner
Maschine läuft.

![Stack](https://img.shields.io/badge/React%2019-React%20Compiler-blue)
![Stack](https://img.shields.io/badge/Vite%208-TypeScript%20strict-blue)
![Stack](https://img.shields.io/badge/Tailwind%204-daisyUI%205-green)

## Was zeigt das Dashboard?

| Seite | Inhalt |
|---|---|
| **Dashboard** | Token-KPIs, Sessions, Nachrichten, Cache-Hit-Ratio und Zeitraum; Token-Zeitverlauf gestapelt (Tag/Woche/Monat × Anbieter/Familie/Gesamt), **Token-Anteile pro Tag** (input/cache/output/reasoning als 100 %-Fläche), Aktivitäts-Heatmap (Woche × Stunde) |
| **Modelle** | Breakdown nach Anbieter & Modellfamilie, Donut-Charts mit Legende, Top-10-Balkendiagramm nach Token-Volumen, Tabelle mit Kontextfenster & Cache-Ratio |
| **Projekte** | Token-Volumen pro Projekt/Verzeichnis, Balkendiagramm + Tabelle |
| **Sessions** | Alle Sessions mit Sortierung/Filter/Pagination, Session-Detail (Token-Breakdown, Cache-Ratio), und die **Cache-Analyse**: Scatterplot Nachrichtenanzahl ↔ Cache-Hit-Ratio mit Regressionsgerade, Pearson-Korrelation und Bucket-Durchschnitten |
| **Cache** | Cache-Hitrate nach Modell, Anbieter oder Familie sowie gewichteter Hitrate-Zeitverlauf |

### Die Cache-Analyse

Die Kernfrage des Projekts: *Gehen mehr Nachrichten pro Session mit einer
besseren Cache-Nutzung einher?* — **Ja.** Die durchschnittliche
Cache-Hit-Ratio steigt monoton mit der Sitzungslänge (von ~50 % bei 1–5
Nachrichten auf ~97 % bei 101+). Sessions mit weniger als 20 Nachrichten sind
standardmäßig ausgeblendet, da sich die Ratio erst nach dem Kontextaufbau
stabilisiert (Threshold per URL-Parameter `?minMessages=` konfigurierbar).

### Die Cache-Seite: Zeitraum, Trend-Verhalten, Tastatur

- **Zeitraum-Vertrag** (`period` / `pperiod` / `periodEnd`, siehe
  `src/lib/period.ts`): `day|week|month` meinen den Kalender-Bucket um
  `period=<Start>`; `pperiod=range` ist ein **explizites, inklusives**
  Von-bis-Fenster `period=<from>&periodEnd=<to>`. Der Server lehnt
  unvollständige, kalendarisch ungültige (z. B. `2026-02-30`) oder umgekehrte
  `from`/`to`-Paare mit 400 ab (`server/dateRange.ts`).
- **Sparse Trend**: Eine Gruppe bekommt nur an Tagen einen Punkt, an denen
  sie Nutzung hat — Lücken werden **nicht** mit 0 aufgefüllt (im Diagramm
  Lücke, in der Tabelle „Tageswerte" als `—`). Die Gesamt-Linie
  (`CACHE_TOTAL_KEY = "__total"`, ein Sentinel; das Label übersetzt der
  Client) hat pro Tag mit irgendeiner Nutzung einen Punkt.
- **Begrenzte Antwort**: `/cache-trend` liefert standardmäßig nur die Top-5-
  Gruppen nach Volumen (Input + Cache-Read + Cache-Write) plus Gesamt;
  explizite `series=`-Keys (leer = keine Auswahl) werden als Auswahl
  respektiert, aber auf die Top-20 nach Volumen begrenzt (Server *und*
  Diagramm). „Alle auswählen" behält die volle Auswahl in Tabelle/URL —
  das Diagramm zeigt nur die Top 20 und sagt das mit einem Hinweis dazu.
  Es gibt keinen Cross-Request-Cache (die `stats.db` ändert sich per
  Watcher); Modell-Metadaten werden nur pro Request gecached.
- **Tastatur/Assistive Technik statt nur Drag**: Über den Graphen ziehen
  geht weiterhin, aber es gibt keinen Brush-Slider mehr. Stattdessen:
  Datumsfelder **Von/Bis + „Zeitraum übernehmen"** (explizites
  Commit-Paar, ohne Halb-Zustände in der URL), im fokussierten Diagramm
  **Pfeiltasten** bewegen den Tag (Tooltip zeigt dann *alle* dargestellten
  Serien, nicht nur Gesamt), **Enter** wählt den Tag als Tagesfilter,
  **Esc** löscht Hover/Kb-Status. Das Diagramm ist kein `role=img`; die
  „Tageswerte"-Tabelle (aufklappbar) ist das textuelle Äquivalent der Serie.
- **Mobile Tabelle**: Die Gruppen-Tabelle läuft in einer beschrifteten,
  fokussierbaren Scroll-Region mit stabilen (sticky) Auswahl-/Label-
  Spalten — die Seite selbst wird nie breiter als der Viewport.

## Architektur

```
~/.local/share/opencode/opencode.db        OpenCode SQLite (v2-Schema,
        │  read-only                       Tabelle session_message)
        ▼
scripts/extract.ts ──────────────► data/stats.db          Analyse-DB
scripts/watch.ts  (mtime-Polling)   (better-sqlite3, WAL) Aggregat-Tabellen:
        │                                   messages, sessions_agg,
        │                                   daily_agg, hourly_agg,
        │                                   project_agg, meta
        ▼
server/index.ts (Hono, Port 3712) ──► /api/stats/*  JSON-API
        │       └──────────────────► statisches Frontend (dist/)
        ▼
React SPA (Vite build) — React Router, Recharts, daisyUI 5
```

- **Datenpipeline:** `session_message` (v2-Schema, `type='assistant'` mit
  `tokens`) wird flach entpackt und inkrementell in eigene Aggregate
  überführt. Die Quell-DB wird **strikt read-only** geöffnet.
- **Auto-Refresh:** Der Watcher erkennt DB-Änderungen (2-s-mtime-Polling),
  der Extractor sync't inkrementell (~ms), das Frontend pollt alle 60 s.
- **Lokale Verbrauchsdaten:** Token-Nutzungsdaten bleiben auf deiner Maschine;
  Modell-Metadaten können von models.dev geladen werden.
- **Keine Preisschätzung:** Die Ansichten zeigen Token- und Cache-Nutzung, keine
  berechneten Kosten oder Listenpreise.

## Setup

```bash
pnpm install

# Daten einmalig synchronisieren (oder --full für Komplett-Rebuild)
pnpm sync

# Server starten (API + Frontend auf einem Port)
pnpm start
# → http://127.0.0.1:3712
```

Für Entwicklung mit Hot Reload:

```bash
pnpm watch   # Extractor im Watch-Modus (Terminal 1)
pnpm start   # API auf :3712 (Terminal 2)
pnpm dev     # Vite Dev-Server auf :5173, proxied /api → :3712 (Terminal 3)
```

## Befehle

| Befehl | Zweck |
|---|---|
| `pnpm sync [--full]` | Extractor: inkrementeller bzw. kompletter Sync |
| `pnpm watch` | Extractor-Watcher (auto-sync bei DB-Änderung) |
| `pnpm start` | Hono-API + statisches Frontend (Port 3712, `PORT`/`STATS_DB` per ENV; Default-Host `127.0.0.1`) |
| `pnpm dev` | Vite-Dev-Server |
| `pnpm build` | Typecheck + Produktionsbuild nach `dist/` |
| `pnpm typecheck` | Nur Typecheck |
| `pnpm test:screenshots` | UI-Review-Screenshots (Playwright, siehe `tests/screenshots/`) |
| `pnpm test:contract` | Node/tsx-Vertragstests (Cache-Ratio, Metadaten-Familien, Perioden inkl. Property-Tests, Cache-Gruppen/Trend, Datumsbereichs-Validierung) — läuft auch in CI |

## Datenschema & Datenschutz

- Gelesen wird ausschließlich `~/.local/share/opencode/opencode.db`
  (**read-only**, `readonly: true` – better-sqlite3 v13 unterstützt den
  `file:?mode=ro`-URI hier nicht).
- Geschrieben wird nur in die eigene Analyse-DB `data/stats.db` (gitignored).
- Das Schema der Analyse-DB ist in [`docs/stats-db-schema.md`](docs/stats-db-schema.md)
  dokumentiert.
- Token-Nutzungsdaten verlassen den Rechner nicht. Modellnamen und
  Metadaten können zur Laufzeit von models.dev geladen werden.

## Tech-Stack

- **Frontend:** React 19 + React Compiler, React Router, Recharts 3,
  Tailwind CSS 4 + daisyUI 5 (Theme folgt dem System), eigenes schlankes
  i18n (de/en, `{placeholder}`-Interpolation – Muster wie
  [ocgo-price-tracker](https://github.com/…))
- **Server:** Hono + @hono/node-server
- **Pipeline:** better-sqlite3, TypeScript strict, tsx
- **Qualität:** Playwright-Screenshot-Harness + Vision-Agent-Review
  (ui-review-Skill), unabhängige Verify-Agents gegen die Quell-DB

## Projekt-Workflow

Dieses Projekt wird agenten-getrieben entwickelt: `agents.todo.md` ist die
Todo-Quelle der Wahrheit. Todos werden nur entfernt, wenn ein separater
Verify-Agent sie bestätigt hat (Typecheck/Build/Laufzeit-Gegenprobe gegen die
Quell-DB). Konventionen stehen in [`AGENTS.md`](AGENTS.md).
Der Listener bindet standardmäßig ausschließlich an `127.0.0.1`. Für absichtlich konfigurierten Netzwerkzugriff `HOST` festlegen (API), bzw. `DEV_HOST` (Dev-UI). Ohne zusätzliche Authentifizierung nur in einem vertrauenswürdigen, beschränkten Netzwerk verwenden.
