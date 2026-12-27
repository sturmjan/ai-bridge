/**
 * Migrace schematu. Kazda polozka se spusti prave jednou, v poradi podle
 * `version`, a cislo se zapise do `meta.schema_version`.
 *
 * SQL je zamerne INLINE v JS, ne v samostatnych .sql souborech. Duvod:
 * aplikace se bali do asar archivu a tenhle projekt uz dvakrat narazil na
 * problemy s cestami pri packovani (spawn EINVAL u .cmd, ESM import s holou
 * windowsovou cestou). Inline retezec nema jak selhat na ceste k souboru.
 *
 * Konvence:
 *  - casova razitka jsou INTEGER, epoch v milisekundach
 *  - seznamy (IP, modely, nastroje) jsou TEXT s JSON polem
 *  - verejne ID v URL je TEXT (`public_id`), interni PK je INTEGER kvuli joinum
 */

export const MIGRATIONS = [
  {
    version: 1,
    name: 'init',
    sql: `
-- Klic-hodnota pro schema_version, kill switch, install_id, kalibraci kapacity.
CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);

-- Klient = jedna aplikace, ktera smi volat /api/chat (napr. Centralni aplikace).
CREATE TABLE clients (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id         TEXT    NOT NULL UNIQUE,
  name              TEXT    NOT NULL,
  description       TEXT,
  enabled           INTEGER NOT NULL DEFAULT 1,

  -- 'ask' = kazdy pozadavek rucne, 'ttl' = schvaleni na cas, 'auto' = bez ptani
  approval_mode     TEXT    NOT NULL DEFAULT 'ask',
  -- 'off' = IP se neresi, 'enforce' = jen adresy z client_ips
  ip_mode           TEXT    NOT NULL DEFAULT 'off',
  -- 'any' = duveruj user_id z requestu, 'fixed' = jen z allowed_user_ids, 'none' = neposilat
  user_id_mode      TEXT    NOT NULL DEFAULT 'any',
  allowed_user_ids  TEXT,                  -- JSON pole intu
  allowed_workdirs  TEXT,                  -- JSON pole cest

  -- Politika nastroju a modelu (predava se do claude CLI)
  default_model     TEXT,
  allowed_models    TEXT,                  -- JSON pole; prazdne = bez omezeni
  fallback_models   TEXT,                  -- JSON pole, poradi pro --fallback-model
  default_effort    TEXT,
  max_effort        TEXT,
  allowed_tools     TEXT,                  -- JSON pole pro --allowed-tools
  disallowed_tools  TEXT,                  -- JSON pole pro --disallowed-tools
  permission_mode   TEXT,

  -- Limity
  max_turns_cap     INTEGER,
  max_concurrent    INTEGER NOT NULL DEFAULT 1,
  rpm_limit         INTEGER,
  tokens_day_limit  INTEGER,
  usd_day_limit     REAL,
  priority_class    TEXT    NOT NULL DEFAULT 'batch',   -- 'batch' | 'interactive'
  active_hours      TEXT,                  -- napr. "22:00-06:00", NULL = kdykoliv

  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  last_seen_at      INTEGER,
  notes             TEXT
);

-- Vic aktivnich tokenu na klienta umoznuje rotaci bez vypadku.
CREATE TABLE client_tokens (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id    INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  key_id       TEXT    NOT NULL UNIQUE,    -- verejny prefix, bezpecny do logu i UI
  token_hash   BLOB    NOT NULL,           -- HMAC-SHA256(pepper, secret), NE plaintext
  label        TEXT,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER,
  last_used_at INTEGER,
  revoked_at   INTEGER
);
CREATE INDEX idx_client_tokens_client ON client_tokens(client_id);

CREATE TABLE client_ips (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id  INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  cidr       TEXT    NOT NULL,             -- IPv4 i IPv6, vc. /prefix
  label      TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_client_ips_client ON client_ips(client_id);

-- Jeden radek = jeden pozadavek na /api/chat, vcetne odmitnutych.
CREATE TABLE requests (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id           TEXT    NOT NULL UNIQUE,
  client_id           INTEGER REFERENCES clients(id) ON DELETE SET NULL,
  token_id            INTEGER REFERENCES client_tokens(id) ON DELETE SET NULL,

  started_at          INTEGER NOT NULL,
  finished_at         INTEGER,
  duration_ms         INTEGER,

  from_ip             TEXT,                -- po vyhodnoceni trust proxy
  from_ip_raw         TEXT,                -- skutecny peer socketu
  ca_user_id          INTEGER,             -- identita uzivatele v CA
  session_id          TEXT,
  workdir             TEXT,
  model               TEXT,
  effort              TEXT,
  max_turns           INTEGER,

  prompt_chars        INTEGER,
  prompt_preview      TEXT,                -- vzdy, zkraceny
  prompt_full         TEXT,                -- maze retence
  response_chars      INTEGER,
  response_preview    TEXT,
  response_full       TEXT,                -- maze retence

  status              TEXT NOT NULL,       -- ok|error|denied|timeout|quota|ip_blocked|usage_limit|killed
  error_code          TEXT,
  error               TEXT,

  in_tokens           INTEGER,
  out_tokens          INTEGER,
  cache_create_tokens INTEGER,
  cache_read_tokens   INTEGER,
  total_tokens        INTEGER,
  cost_usd            REAL,
  tool_count          INTEGER
);
CREATE INDEX idx_requests_client_started ON requests(client_id, started_at);
CREATE INDEX idx_requests_started        ON requests(started_at);
CREATE INDEX idx_requests_status_started ON requests(status, started_at);

CREATE TABLE tool_calls (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id     INTEGER NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
  seq            INTEGER NOT NULL,
  name           TEXT,                     -- bez prefixu mcp__centrani__
  raw_name       TEXT,
  is_mcp         INTEGER NOT NULL DEFAULT 0,
  args_json      TEXT,
  result_preview TEXT,
  result_chars   INTEGER,
  is_error       INTEGER NOT NULL DEFAULT 0,
  started_at     INTEGER,
  duration_ms    INTEGER
);
CREATE INDEX idx_tool_calls_request ON tool_calls(request_id, seq);
CREATE INDEX idx_tool_calls_name    ON tool_calls(name, started_at);

-- Bezpecnostni udalosti: prihlaseni, odmitnute IP, prekrocene kvoty, sprava tokenu.
CREATE TABLE auth_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  at          INTEGER NOT NULL,
  kind        TEXT    NOT NULL,
  client_id   INTEGER,
  token_id    INTEGER,
  admin_id    INTEGER,
  ip          TEXT,
  user_agent  TEXT,
  detail_json TEXT
);
CREATE INDEX idx_auth_events_at      ON auth_events(at);
CREATE INDEX idx_auth_events_kind_at ON auth_events(kind, at);
CREATE INDEX idx_auth_events_ip_at   ON auth_events(ip, at);

CREATE TABLE approvals (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id        INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  granted_at       INTEGER NOT NULL,
  expires_at       INTEGER NOT NULL,
  ttl_sec          INTEGER NOT NULL,
  source           TEXT,
  granted_by_admin INTEGER,
  revoked_at       INTEGER,
  revoke_reason    TEXT
);
CREATE INDEX idx_approvals_client_expires ON approvals(client_id, expires_at);

-- Denni rollup pro dashboard a kontrolu dennich kvot bez skenovani historie.
CREATE TABLE usage_daily (
  day                 TEXT    NOT NULL,    -- YYYY-MM-DD v nakonfigurovane zone
  client_id           INTEGER NOT NULL,
  model               TEXT    NOT NULL DEFAULT '',
  requests            INTEGER NOT NULL DEFAULT 0,
  errors              INTEGER NOT NULL DEFAULT 0,
  in_tokens           INTEGER NOT NULL DEFAULT 0,
  out_tokens          INTEGER NOT NULL DEFAULT 0,
  cache_create_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens   INTEGER NOT NULL DEFAULT 0,
  cost_usd            REAL    NOT NULL DEFAULT 0,
  tool_calls          INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, client_id, model)
);

-- Prepnuti modelu degradacnim zebrikem, pozastaveni jisticem, kalibrace kapacity.
CREATE TABLE budget_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  at          INTEGER NOT NULL,
  client_id   INTEGER,
  kind        TEXT    NOT NULL,   -- downgrade|circuit_open|circuit_close|calibration|threshold_alert
  window_kind TEXT,               -- '5h' | '7d'
  used_pct    REAL,
  from_model  TEXT,
  to_model    TEXT,
  detail_json TEXT
);
CREATE INDEX idx_budget_events_at ON budget_events(at);
`,
  },
  {
    version: 2,
    name: 'provider',
    sql: 'ALTER TABLE requests ADD COLUMN provider TEXT;',
  },
  {
    version: 3,
    name: 'user_agent',
    sql: 'ALTER TABLE requests ADD COLUMN user_agent TEXT;',
  },
  {
    version: 4,
    name: 'key_name',
    sql: 'ALTER TABLE requests ADD COLUMN key_name TEXT;',
  },
];
