-- ===========================================================
-- Supabase Database Trigger: Auto-create user records
-- ===========================================================
-- This trigger automatically creates a record in the 'users' table
-- when a new user signs up via Supabase Auth
--
-- HOW TO APPLY:
-- 1. Go to Supabase Dashboard → SQL Editor
-- 2. Create a new query
-- 3. Paste this entire SQL and run it
-- ===========================================================

-- Function to handle new user creation
-- Profile, billing, and integration settings now live on the accounts table.
-- This trigger only creates a minimal user row; account provisioning handles the rest.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.users (
    id,
    email,
    role,
    timezone,
    first_name,
    last_name,
    can_use_app,
    created_at,
    updated_at
  )
  VALUES (
    NEW.id,
    NEW.email,
    'user',
    COALESCE(NEW.raw_user_meta_data->>'timezone', 'UTC'),
    NULLIF(NEW.raw_user_meta_data->>'first_name', ''),
    NULLIF(NEW.raw_user_meta_data->>'last_name', ''),
    true,
    NOW(),
    NOW()
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Trigger that fires after a new user is created in auth.users
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- ===========================================================
-- VERIFICATION
-- ===========================================================
-- After running this, test by signing up a new user
-- Then check: SELECT * FROM users ORDER BY created_at DESC;
-- ===========================================================

