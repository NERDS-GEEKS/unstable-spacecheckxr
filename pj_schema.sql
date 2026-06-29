-- ═══════════════════════════════════════════════════════════════
-- POIs JOURNEY — public.pj_* TABLES ONLY (Supabase / PostgreSQL)
-- Scope: does not alter ar_* or any other NavMe Suhas House tables.
-- Additive: only creates pj_* objects. Dependency order below.
-- ═══════════════════════════════════════════════════════════════

-- ────────────────────────────────────────────────
-- pj_users
-- ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.pj_users (
  id uuid NOT NULL DEFAULT gen_random_uuid (),
  user_name character varying(200) NOT NULL,
  email character varying(200) NOT NULL,
  last_seen_at timestamp with time zone NULL DEFAULT now(),
  created_at timestamp with time zone NULL DEFAULT now(),
  CONSTRAINT pj_users_pkey PRIMARY KEY (id),
  CONSTRAINT pj_users_email_key UNIQUE (email)
) TABLESPACE pg_default;

CREATE INDEX IF NOT EXISTS idx_pj_users_email ON public.pj_users USING btree (email) TABLESPACE pg_default;

-- ────────────────────────────────────────────────
-- pj_pois
-- ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.pj_pois (
  id uuid NOT NULL DEFAULT gen_random_uuid (),
  poi_name character varying(200) NOT NULL,
  description text NULL,
  pos_x numeric NOT NULL,
  pos_y numeric NOT NULL,
  pos_z numeric NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NULL DEFAULT true,
  created_at timestamp with time zone NULL DEFAULT now(),
  CONSTRAINT pj_pois_pkey PRIMARY KEY (id)
) TABLESPACE pg_default;

CREATE INDEX IF NOT EXISTS idx_pj_pois_sort ON public.pj_pois USING btree (sort_order) TABLESPACE pg_default;

-- ────────────────────────────────────────────────
-- pj_journeys
-- ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.pj_journeys (
  id uuid NOT NULL DEFAULT gen_random_uuid (),
  user_email character varying(200) NOT NULL,
  user_name character varying(200) NULL,
  total_pois integer NOT NULL DEFAULT 0,
  completed_pois integer NOT NULL DEFAULT 0,
  status character varying(20) NOT NULL DEFAULT 'in_progress'::character varying,
  started_at timestamp with time zone NULL DEFAULT now(),
  completed_at timestamp with time zone NULL,
  CONSTRAINT pj_journeys_pkey PRIMARY KEY (id),
  CONSTRAINT chk_journey_status CHECK (
    (status)::text = ANY (
      ARRAY[
        'in_progress'::character varying,
        'completed'::character varying,
        'cancelled'::character varying
      ]::text[]
    )
  )
) TABLESPACE pg_default;

CREATE INDEX IF NOT EXISTS idx_pj_journeys_user ON public.pj_journeys USING btree (user_email) TABLESPACE pg_default;
CREATE INDEX IF NOT EXISTS idx_pj_journeys_status ON public.pj_journeys USING btree (status) TABLESPACE pg_default;

-- ────────────────────────────────────────────────
-- pj_journey_reviews
-- ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.pj_journey_reviews (
  id uuid NOT NULL DEFAULT gen_random_uuid (),
  journey_id uuid NOT NULL,
  poi_id uuid NOT NULL,
  image_url text NULL,
  image_path text NULL,
  review_text text NULL,
  rating integer NULL DEFAULT 5,
  sentiment character varying(20) NULL DEFAULT 'positive'::character varying,
  distance_to_poi numeric NULL,
  pos_x numeric NULL,
  pos_y numeric NULL,
  pos_z numeric NULL,
  created_at timestamp with time zone NULL DEFAULT now(),
  CONSTRAINT pj_journey_reviews_pkey PRIMARY KEY (id),
  CONSTRAINT pj_journey_reviews_journey_id_fkey FOREIGN KEY (journey_id) REFERENCES public.pj_journeys (id) ON DELETE CASCADE,
  CONSTRAINT pj_journey_reviews_poi_id_fkey FOREIGN KEY (poi_id) REFERENCES public.pj_pois (id) ON DELETE CASCADE,
  CONSTRAINT chk_rating CHECK (
    (rating >= 1) AND (rating <= 5)
  ),
  CONSTRAINT chk_sentiment CHECK (
    (sentiment)::text = ANY (
      ARRAY[
        'positive'::character varying,
        'negative'::character varying
      ]::text[]
    )
  )
) TABLESPACE pg_default;

CREATE INDEX IF NOT EXISTS idx_pj_reviews_journey ON public.pj_journey_reviews USING btree (journey_id) TABLESPACE pg_default;
CREATE INDEX IF NOT EXISTS idx_pj_reviews_poi ON public.pj_journey_reviews USING btree (poi_id) TABLESPACE pg_default;

-- ────────────────────────────────────────────────
-- pj_user_submitted_points (custom/community points)
-- ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.pj_user_submitted_points (
  id uuid NOT NULL DEFAULT gen_random_uuid (),
  owner character varying(200) NOT NULL,
  user_email character varying(200) NOT NULL,
  user_name character varying(200) NULL,
  title character varying(200) NULL,
  review_text text NOT NULL,
  rating integer NULL DEFAULT 5,
  sentiment character varying(20) NULL DEFAULT 'positive'::character varying,
  image_url text NULL,
  image_path text NULL,
  pos_x numeric NOT NULL,
  pos_y numeric NOT NULL,
  pos_z numeric NOT NULL,
  status character varying(20) NOT NULL DEFAULT 'pending'::character varying,
  created_at timestamp with time zone NULL DEFAULT now(),
  CONSTRAINT pj_user_submitted_points_pkey PRIMARY KEY (id),
  CONSTRAINT chk_pj_user_submitted_points_rating CHECK (
    (rating >= 1) AND (rating <= 5)
  ),
  CONSTRAINT chk_pj_user_submitted_points_sentiment CHECK (
    (sentiment)::text = ANY (
      ARRAY[
        'positive'::character varying,
        'negative'::character varying
      ]::text[]
    )
  ),
  CONSTRAINT chk_pj_user_submitted_points_status CHECK (
    (status)::text = ANY (
      ARRAY[
        'pending'::character varying,
        'approved'::character varying,
        'rejected'::character varying
      ]::text[]
    )
  )
) TABLESPACE pg_default;

CREATE INDEX IF NOT EXISTS idx_pj_user_submitted_points_owner ON public.pj_user_submitted_points USING btree (owner) TABLESPACE pg_default;
CREATE INDEX IF NOT EXISTS idx_pj_user_submitted_points_status ON public.pj_user_submitted_points USING btree (status) TABLESPACE pg_default;
CREATE INDEX IF NOT EXISTS idx_pj_user_submitted_points_created_at ON public.pj_user_submitted_points USING btree (created_at desc) TABLESPACE pg_default;

-- ═══════════════════════════════════════════════════════════════
-- ROW LEVEL SECURITY (optional — mirrors supabase_tables.sql)
-- Enable if you use the anon key from the app; tighten for production.
-- ═══════════════════════════════════════════════════════════════

ALTER TABLE public.pj_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pj_pois ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pj_journeys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pj_journey_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pj_user_submitted_points ENABLE ROW LEVEL SECURITY;

-- Drop policies if re-running this script (idempotent policy names)
DROP POLICY IF EXISTS "Allow all for anon" ON public.pj_users;
DROP POLICY IF EXISTS "Allow all for anon" ON public.pj_pois;
DROP POLICY IF EXISTS "Allow all for anon" ON public.pj_journeys;
DROP POLICY IF EXISTS "Allow all for anon" ON public.pj_journey_reviews;
DROP POLICY IF EXISTS "Allow all for anon" ON public.pj_user_submitted_points;

CREATE POLICY "Allow all for anon" ON public.pj_users FOR ALL TO anon USING (true) WITH CHECK (true);
CREATE POLICY "Allow all for anon" ON public.pj_pois FOR ALL TO anon USING (true) WITH CHECK (true);
CREATE POLICY "Allow all for anon" ON public.pj_journeys FOR ALL TO anon USING (true) WITH CHECK (true);
CREATE POLICY "Allow all for anon" ON public.pj_journey_reviews FOR ALL TO anon USING (true) WITH CHECK (true);
CREATE POLICY "Allow all for anon" ON public.pj_user_submitted_points FOR ALL TO anon USING (true) WITH CHECK (true);

-- PostgREST uses the anon role with the anon API key — tables must allow DML for anon (not only SELECT).
GRANT INSERT, UPDATE, DELETE ON public.pj_users TO anon;
GRANT INSERT, UPDATE, DELETE ON public.pj_pois TO anon;
GRANT INSERT, UPDATE, DELETE ON public.pj_journeys TO anon;
GRANT INSERT, UPDATE, DELETE ON public.pj_journey_reviews TO anon;
GRANT INSERT, UPDATE, DELETE ON public.pj_user_submitted_points TO anon;
