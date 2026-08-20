-- ==========================================
-- VoiceGuard Supabase Schema
-- ==========================================

-- 1. Profiles Table (For users)
CREATE TABLE IF NOT EXISTS profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id),
  full_name TEXT NOT NULL,
  emergency_contact_email TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 2. Analyses Table (Stores the call results)
CREATE TABLE IF NOT EXISTS analyses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id), -- Can be NULL for guest reports
  risk_level TEXT NOT NULL,
  aurigin_score INTEGER NOT NULL,
  aurigin_verdict TEXT DEFAULT 'unknown',
  aurigin_segments JSONB DEFAULT '[]'::jsonb,
  keyword_score INTEGER NOT NULL,
  detected_keywords TEXT[] NOT NULL DEFAULT '{}',
  transcript TEXT NOT NULL,
  shared_report_slug TEXT NOT NULL UNIQUE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Migration: add aurigin_verdict and aurigin_segments to existing tables
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS aurigin_verdict TEXT DEFAULT 'unknown';
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS aurigin_segments JSONB DEFAULT '[]'::jsonb;

-- Migration: multi-signal risk scoring (§4.5) and report contents (§4.13)
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS combined_score INTEGER;
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS scam_category TEXT;
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS signal_breakdown JSONB;
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS intent_flags TEXT[] DEFAULT '{}';

-- Migration: scam progression timeline (§4.10), caller number + evidence
-- audio (§6) and the auto-drafted complaint text (§6.6)
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS scam_progression JSONB;
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS caller_number TEXT;
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS audio_url TEXT;
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS complaint_text TEXT;

-- Migration: evidence package generator (integrity + provenance)
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS original_filename TEXT;
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS original_sha256 TEXT;
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS original_metadata JSONB;
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS aurigin_confidence INTEGER;
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS aurigin_model TEXT;
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS transcript_segments JSONB;
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS transcript_model TEXT;
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS transcript_language TEXT;

-- Evidence attachments: user-provided supporting files (screenshots, call
-- logs, messages, payment proofs, etc.). Original files are never modified.
CREATE TABLE IF NOT EXISTS evidence_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  analysis_id UUID REFERENCES analyses(id) ON DELETE CASCADE NOT NULL,
  filename TEXT NOT NULL,
  mime_type TEXT,
  size_bytes BIGINT NOT NULL,
  sha256 TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Chain of custody: immutable append-only audit trail of evidence events.
CREATE TABLE IF NOT EXISTS evidence_chain_of_custody (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  analysis_id UUID REFERENCES analyses(id) ON DELETE CASCADE NOT NULL,
  event_type TEXT NOT NULL,
  action TEXT NOT NULL,
  actor TEXT NOT NULL,
  occurred_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
  details JSONB
);

-- Generated evidence packages (one ZIP per row; zip hash for verification).
CREATE TABLE IF NOT EXISTS evidence_packages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  analysis_id UUID REFERENCES analyses(id) ON DELETE CASCADE NOT NULL,
  evidence_id TEXT NOT NULL,
  zip_sha256 TEXT NOT NULL,
  zip_size_bytes BIGINT NOT NULL,
  incident_info JSONB,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Migration: emergency contact phone (stored for contact purposes)
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS emergency_contact_phone TEXT;

-- Migration: complainant details used to fully auto-fill the cybercrime
-- complaint draft (no placeholders left in the generated complaint).
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS address TEXT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS contact_number TEXT;


-- 3. Shared Reports Table (For the shareable links)
CREATE TABLE IF NOT EXISTS shared_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  analysis_id UUID REFERENCES analyses(id) ON DELETE CASCADE NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMP WITH TIME ZONE DEFAULT (timezone('utc'::text, now()) + interval '30 days') NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 4. Feedback Table (For thumbs up/down)
CREATE TABLE IF NOT EXISTS feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  analysis_id UUID REFERENCES analyses(id) ON DELETE CASCADE,
  user_id UUID REFERENCES auth.users(id),
  is_helpful BOOLEAN NOT NULL,
  comment TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 5. Complaint Drafts Table (Stores AI-generated complaint drafts for logged-in users)
CREATE TABLE IF NOT EXISTS complaint_drafts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id),
  incident_type TEXT,
  details JSONB,
  generated_complaint TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Turn off RLS temporarily so everything works smoothly without complex auth setups
ALTER TABLE profiles DISABLE ROW LEVEL SECURITY;
ALTER TABLE analyses DISABLE ROW LEVEL SECURITY;
ALTER TABLE shared_reports DISABLE ROW LEVEL SECURITY;
ALTER TABLE feedback DISABLE ROW LEVEL SECURITY;
ALTER TABLE complaint_drafts DISABLE ROW LEVEL SECURITY;
ALTER TABLE evidence_attachments DISABLE ROW LEVEL SECURITY;
ALTER TABLE evidence_chain_of_custody DISABLE ROW LEVEL SECURITY;
ALTER TABLE evidence_packages DISABLE ROW LEVEL SECURITY;
