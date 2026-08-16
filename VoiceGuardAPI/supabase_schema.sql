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

-- Migration: SMS backup alert (§7.5) — emergency contact phone
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS emergency_contact_phone TEXT;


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
