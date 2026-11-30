-- Keep the Supabase auth -> public.users trigger aligned with the current users schema.
-- Without this, auth.admin.createUser() fails with "Database error creating new user"
-- because the old trigger still referenced removed columns.

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  INSERT INTO public.users (
    id,
    email,
    role,
    timezone,
    first_name,
    last_name,
    can_use_app,
    account_id,
    site_id,
    created_at,
    updated_at
  )
  VALUES (
    NEW.id,
    NEW.email,
    'user',
    COALESCE(NULLIF(NEW.raw_user_meta_data->>'timezone', ''), 'UTC'),
    NULLIF(NEW.raw_user_meta_data->>'first_name', ''),
    NULLIF(NEW.raw_user_meta_data->>'last_name', ''),
    true,
    NULL,
    NULL,
    NOW(),
    NOW()
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;
