-- Models table for AI model comparison data
CREATE TABLE IF NOT EXISTS models (
    id UUID PRIMARY KEY,
    name VARCHAR(500) NOT NULL,
    slug VARCHAR(255) NOT NULL UNIQUE,
    provider VARCHAR(255) NOT NULL,
    provider_logo VARCHAR(100),
    intelligence_index INTEGER,
    coding_index DECIMAL(5, 2),
    terminal_bench_score DECIMAL(5, 2),
    terminal_bench_41_score DECIMAL(5, 2),
    terminal_bench_41_cost_per_task DECIMAL(10, 4),
    terminal_bench_41_cost_per_successful_task DECIMAL(10, 4),
    deep_swe_score DECIMAL(5, 2),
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
    aa_intelligence_cost_per_task DECIMAL(10, 4),
    terminal_bench_cost_per_task DECIMAL(10, 4),
    deep_swe_cost_per_task DECIMAL(10, 4),
    coding_agent_cost_per_task DECIMAL(10, 4),
    terminal_bench_cost_per_successful_task DECIMAL(10, 4),
    deep_swe_cost_per_successful_task DECIMAL(10, 4),
    coding_agent_cost_per_successful_task DECIMAL(10, 4),
    aa_coding_agent_index DECIMAL(5, 2),
    aa_coding_agent_cost_per_task DECIMAL(10, 4),
    aa_coding_agent_name VARCHAR(100),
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

-- Index for faster queries
CREATE INDEX IF NOT EXISTS idx_models_category ON models(category);
CREATE INDEX IF NOT EXISTS idx_models_intelligence ON models(intelligence_index DESC);
CREATE INDEX IF NOT EXISTS idx_models_coding ON models(coding_index DESC);
CREATE INDEX IF NOT EXISTS idx_models_benchlm_coding ON models(benchlm_coding_score DESC);
CREATE INDEX IF NOT EXISTS idx_models_cost ON models(cost_per_task);
CREATE INDEX IF NOT EXISTS idx_models_slug ON models(slug);

-- Update trigger
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$ language 'plpgsql';

DROP TRIGGER IF EXISTS models_updated_at ON models;
CREATE TRIGGER models_updated_at
    BEFORE UPDATE ON models
    FOR EACH ROW
    EXECUTE FUNCTION update_updated_at();

-- PinchBench 2.0.0 (OpenClaw). The measurements live in their own table:
-- a PinchBench run is not an Artificial Analysis catalog model, and mixing
-- the two would put a score and a cost from two different sources on one row.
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
