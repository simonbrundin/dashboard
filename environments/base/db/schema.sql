-- Kanoniskt schema för dashboardens databas.
--
-- Det här är den enda definitionen av tabellerna: dev applicerar filen
-- via init-container och prod via Atlas. Applikationens INSERT-sats i
-- server/utils/modelRows.ts ska matcha kolumnerna här - en kolumn som
-- skrivs av appen men saknas här ger "column does not exist" i dev.
--
-- Kolumnerna är nullable där appen kan skriva null: t.ex. intelligence_index
-- och category sätts till null när Artificial Analysis inte har värden.

CREATE TABLE IF NOT EXISTS models (
    id TEXT PRIMARY KEY,
    name VARCHAR(500) NOT NULL,
    slug VARCHAR(255) NOT NULL UNIQUE,
    provider VARCHAR(255) NOT NULL,
    provider_logo VARCHAR(100),
    intelligence_index INTEGER,
    coding_index DECIMAL(5, 2),
    terminal_bench_score DECIMAL(5, 2),
    terminal_bench_cost_per_task DECIMAL(10, 4),
    terminal_bench_cost_per_successful_task DECIMAL(10, 4),
    terminal_bench_41_score DECIMAL(5, 2),
    terminal_bench_41_cost_per_task DECIMAL(10, 4),
    terminal_bench_41_cost_per_successful_task DECIMAL(10, 4),
    deep_swe_score DECIMAL(5, 2),
    deep_swe_cost_per_task DECIMAL(10, 4),
    deep_swe_cost_per_successful_task DECIMAL(10, 4),
    deep_swe_harness VARCHAR(50),
    deep_swe_reasoning_effort VARCHAR(30),
    deep_swe_ci_low DECIMAL(6, 2),
    deep_swe_ci_high DECIMAL(6, 2),
    deep_swe_runs INTEGER,
    deep_swe_pass_at_4 DECIMAL(6, 2),
    deep_swe_tasks_attempted INTEGER,
    deep_swe_passed_attempts INTEGER,
    deep_swe_attempts INTEGER,
    deep_swe_mean_input_tokens DECIMAL(16, 2),
    deep_swe_mean_uncached_input_tokens DECIMAL(16, 2),
    deep_swe_mean_cache_read_tokens DECIMAL(16, 2),
    deep_swe_mean_cache_write_tokens DECIMAL(16, 2),
    deep_swe_mean_output_tokens DECIMAL(16, 2),
    deep_swe_mean_reasoning_tokens DECIMAL(16, 2),
    deep_swe_median_agent_steps DECIMAL(10, 2),
    deep_swe_mean_duration_seconds DECIMAL(12, 2),
    benchlm_coding_score DECIMAL(5, 2),
    benchlm_evidence_status VARCHAR(30),
    benchlm_model_name VARCHAR(500),
    benchlm_match_type VARCHAR(20),
    aa_coding_agent_index DECIMAL(5, 2),
    aa_coding_agent_cost_per_task DECIMAL(10, 4),
    aa_coding_agent_name VARCHAR(100),
    aa_intelligence_cost_per_task DECIMAL(10, 4),
    estimated_cost_per_task DECIMAL(10, 4),
    cost_per_task DECIMAL(10, 4),
    input_price_per_m DECIMAL(10, 2),
    output_price_per_m DECIMAL(10, 2),
    cache_hit_price_per_m DECIMAL(10, 2),
    cache_write_price_per_m DECIMAL(10, 2),
    category VARCHAR(50),
    strengths TEXT[],
    context_window VARCHAR(100),
    open_weights BOOLEAN DEFAULT FALSE,
    speed INTEGER,
    latency DECIMAL(10, 2),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_models_category ON models(category);
CREATE INDEX IF NOT EXISTS idx_models_intelligence ON models(intelligence_index DESC);
CREATE INDEX IF NOT EXISTS idx_models_coding ON models(coding_index DESC);
CREATE INDEX IF NOT EXISTS idx_models_benchlm_coding ON models(benchlm_coding_score DESC);
CREATE INDEX IF NOT EXISTS idx_models_cost ON models(cost_per_task);
CREATE INDEX IF NOT EXISTS idx_models_slug ON models(slug);

-- PinchBench 2.0.0 (OpenClaw). Mätningarna ligger i en egen tabell: en
-- PinchBench-körning är inte en katalogmodell från Artificial Analysis, och
-- att blanda dem skulle sätta ett score och en kostnad från två olika
-- källor på samma rad.
CREATE TABLE IF NOT EXISTS pinch_bench_results (
    model VARCHAR(120) PRIMARY KEY,
    label VARCHAR(120) NOT NULL,
    provider VARCHAR(100),
    benchmark_version VARCHAR(20) NOT NULL,
    harness VARCHAR(50) NOT NULL,
    openclaw_versions TEXT,
    runs INTEGER NOT NULL,
    tasks_attempted INTEGER NOT NULL,
    tasks_solved INTEGER NOT NULL,
    timeouts INTEGER NOT NULL,
    pass_rate DECIMAL(6, 2) NOT NULL,
    mean_score DECIMAL(6, 2) NOT NULL,
    ci_low DECIMAL(6, 2) NOT NULL,
    ci_high DECIMAL(6, 2) NOT NULL,
    total_cost_usd DECIMAL(12, 4),
    cost_per_attempt DECIMAL(12, 4),
    cost_per_solved_task DECIMAL(12, 4),
    matched_slug VARCHAR(255),
    match_type VARCHAR(20),
    latest_submission_at TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_pinch_bench_pass_rate ON pinch_bench_results(pass_rate DESC);
CREATE INDEX IF NOT EXISTS idx_pinch_bench_matched ON pinch_bench_results(matched_slug);

-- Uppgraderingskörningar för Talos/Kubernetes. Hela körningen ligger som
-- JSONB i state-kolumnen: den läses och skrivs alltid som en helhet, och
-- kolumnerna utanför JSON:en finns bara för att kunna sortera och felsöka.
-- Dashboarden skapar tabellen själv om den saknas, men den ska finnas här så
-- att Atlas äger schemat i prod.
CREATE TABLE IF NOT EXISTS talos_upgrade_runs (
    id TEXT PRIMARY KEY,
    kind VARCHAR(30) NOT NULL,
    status VARCHAR(30) NOT NULL,
    target_version VARCHAR(30),
    state JSONB NOT NULL,
    started_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_talos_upgrade_runs_started ON talos_upgrade_runs(started_at DESC);

-- Ikoner som valts i tjänstekatalogen (/katalog). En rad per komponent
-- (component_id = komponentens id i katalogen, t.ex. flux-system/dashboard).
-- Katalogens metadata i Kubernetes/Git är fortfarande standard; den här
-- tabellen är en override från UI:t. Appen skapar tabellen själv om den
-- saknas (server/utils/catalogIcons.ts), men den ska finnas här så att
-- Atlas äger schemat i prod.
CREATE TABLE IF NOT EXISTS catalog_icons (
    component_id TEXT PRIMARY KEY,
    icon VARCHAR(100) NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Aktivitetslogg för portalens skrivande åtgärder (Talos reboot/uppgradering,
-- Flux reconcile, rollback-PR, Golden Path, modellimporter m.m.). Varje
-- försök loggas - även nekade (status = 'denied'). Appen skapar tabellen
-- själv om den saknas (server/utils/portalAudit.ts), men den ska finnas här
-- så att Atlas äger schemat i prod.
CREATE TABLE IF NOT EXISTS portal_audit_log (
    id BIGSERIAL PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    actor TEXT NOT NULL,
    actor_role VARCHAR(20) NOT NULL,
    action VARCHAR(80) NOT NULL,
    target_type VARCHAR(40),
    target_id TEXT,
    status VARCHAR(20) NOT NULL,
    summary TEXT,
    source_ip TEXT,
    detail JSONB
);

CREATE INDEX IF NOT EXISTS idx_portal_audit_log_created ON portal_audit_log(created_at DESC, id DESC);
