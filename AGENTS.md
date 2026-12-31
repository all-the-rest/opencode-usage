# AGENTS.md — opencode-usage

> **Nur Regeln, keine Entscheidungen:** Dauerhafte Entscheidungen, Begründungen, Messwerte
> und Historie gehören in `docs/` bzw. die Projekt-Doku, offene Punkte nach
> `agents.todo.md`, Erledigtes in die Git-Historie — diese Datei nur Regeln.

## Zweck
Lokales Single-User-Dashboard für OpenCode-Token-/Kostenverbrauch. Quelle:
`~/.local/share/opencode/opencode.db` (SQLite) — IMMER strikt read-only via
`new Database(path, { fileMustExist: true, readonly: true })` (nicht per `file:?mode=ro`-URI).
Analyse-DB: `data/stats.db` (better-sqlite3).

**Einzige Schreib-Ausnahme auf die Quell-DB** ist `scripts/prune-source.ts` (`pnpm prune-source`
— `pnpm prune` ist pnpm-eigen, NICHT unser Script; Automatik in `pnpm watch`): Retention in
Kalendermonaten, konfigurierbar (Vorrang `--cutoff`/`--days` > `--months` >
`PRUNE_RETENTION_MONTHS` > Default 2). Löscht nur `session_message`-Zeilen und NUR in der
Reihenfolge sync → Preflight → Delta-Archiv → Delete (Archiv je Cutoff-Monat:
`~/.local/share/opencode/opencode-prune-archive-YYYYMM.db`). `--full` nach einem Prune braucht
`--force`. Details: docs/stats-db-schema.md.

## Konventionen
- pnpm, Node >= 22, TypeScript strict (`noUncheckedIndexedAccess` an).
- React 19 + React Compiler (vite.config): keine manuellen useMemo/useCallback nötig.
- React Router v8 (`react-router`-Paket, `createBrowserRouter`). URL-Sync: ALLE Filter- und
  Ansichts-States via `useSearchParams` in die URL — geteilte Links stellen den Zustand exakt
  wieder her; neue Features von Anfang an damit bauen, Bestand ohne Sync sind Bugs.
- Tailwind CSS 4 (@tailwindcss/vite) + daisyUI 5; Theme folgt dem System (prefers-color-scheme,
  Inline-Script in index.html). Charts: Recharts 3; Heatmap als CSS-Grid selbst bauen.
- i18n: eigenes `src/lib/i18n.ts` (Muster `~/dev/ocgo-price-tracker/src/i18n.ts`):
  `Lang = "de" | "en"`, Plain-Object-Dictionary, `{placeholder}`-Interpolation, keine Library.
- Model-Metadaten: `@opencode-ai/models` → `make().providers()` (ProviderMap: provider.id/name,
  models mit id/name/family/limit/cost).
- Server: Hono + @hono/node-server, Standardport 3712. `dev:all` kann bei
  belegtem Port ausweichen; Vites `/api`-Proxy folgt dem gewählten API-Port.
  `pnpm start` serviert API + `dist/` statisch.

## Befehle
- `pnpm dev:all` – **Komplette Dev-Umgebung mit EINEM Befehl**: Extractor-Watch
  + Hono-API (bevorzugt :3712) + Vite (bevorzugt :5173), präfixierte Ausgaben
  ([watch]/[api]/[web]); belegte Ports werden automatisch übersprungen; gewählte
  Ports und Frontend-URL stehen in der Ausgabe. `DEV_API_PORT`/`DEV_WEB_PORT`
  setzen bevorzugte Startports. Strg+C beendet alle sauber, bricht ein Prozess
  ab, stoppt der ganze Stack. API via `tsx watch` (server/** → Auto-Reload),
  Frontend via Vite-HMR. In Dev serviert der API-Port **nur die API**.
- `pnpm share` – Dev-Stack starten und das Frontend über Tailscale Serve im
  Tailnet teilen. Beendet den Stack mit Strg+C; danach `pnpm unshare` ausführen.
- `pnpm unshare` – setzt die gesamte Tailscale-Serve-Konfiguration dieses
  Geräts zurück.
- `pnpm sync` – Extractor einmalig/inkrementell (nötig, wenn stats.db hinter opencode.db
  zurückhängt, z. B. nach Reboot ohne Watch)
- `pnpm watch` – Extractor Watch-Modus (allein)
- `pnpm dev` – NUR Vite Dev-Server (kein API-Proxy-Ziel → 502, wenn `pnpm start` nicht separat läuft)
- `pnpm build` – `tsc --noEmit && vite build`; `pnpm typecheck` – nur `tsc --noEmit`
- `pnpm start` – Hono-API + statisches Frontend (:3712, Produktionsart); `pnpm start:prod` – dito
  mit `NODE_ENV=production`
- `pnpm prune-source` – Retention/Prune der Quell-DB, siehe Zweck (ohne `--yes` nur Bericht)
- `pnpm test:prune` – Retention-Fixture-Tests (8 Szenarien): NUR synthetische Fixtures in einem
  frischen OS-Temp-Verzeichnis, berührt NIEMALS die echte opencode.db oder `data/stats.db`
- `pnpm test:pricing` – Referenzpreis-Tests (`src/lib/catalog-pricing.ts`): keine DB, kein Netz,
  keine Schreibzugriffe
- `pnpm test:screenshots` – Playwright-Screenshots (`tests/screenshots/`); nur lokal, nicht in CI.
  Browser und zwei Frontends nötig: `SCREENSHOT_FILLED_URL` (Standard `http://localhost:3712`)
  und `SCREENSHOT_EMPTY_URL` (leere Test-DB, `http://localhost:3713`); `dev:all` allein reicht nicht.

### Startup-Checkliste (Dev)
1. `pnpm dev:all` (oder einzeln: `pnpm watch` + `pnpm start` + `pnpm dev`)
2. Dashboard: URL aus der `dev:all`-Ausgabe (normalerweise
   http://localhost:5173/) — Daten kommen aus `data/stats.db`;
   ohne laufenden Watch/Sync fehlt der aktuelle Tag (Heilung: `pnpm sync`).

## Workflow
- `agents.todo.md` ist die Todo-Quelle der Wahrheit. Neue Todos dort eintragen.
- Todos nur entfernen, wenn ein separater Verify-Subagent sie bestätigt hat; verifizierte
  MÜSSEN entfernt werden.

## Gates
Verzeichnis-lokale Regeln gehören in die `AGENTS.md` **dieses** Verzeichnisses (sie wird geladen,
wenn eine Datei daraus gelesen wird); diese Datei gilt fürs ganze Repo.

Ein Plan in `docs/plans/` beginnt mit `**Status:** Plan | In Arbeit | Done | Empfehlung, nicht implementiert`.

CI (`.github/workflows/ci.yml`) führt `pnpm typecheck`, `pnpm build` und `pnpm test:prune`
aus; dies sind CI-Checks, keine zusätzlichen Pre-Commit-Pflichten. Die kanonischen
Agent-Regeln laufen über `ratchet` (Preset `agent-rules`, Workflow `agent-gates.yml`,
validate/fast/`--no-ratchet`). Vor jedem Commit ist nur `ratchet check`
verpflichtend; CI führt den Check ebenfalls aus.
