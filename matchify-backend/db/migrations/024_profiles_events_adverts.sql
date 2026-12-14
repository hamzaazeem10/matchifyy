-- 024: player photos and bios, and advert posts. Additive and safe to run more than once: two new tables and one new
-- column; nothing that exists is changed or removed.
--
--   media_images   photos people upload (profile photos, advert pictures). Each has a random id, and the API serves it
--                  at /api/media/<id>, so it can be used in an <img> without a sign-in header. Replacing or removing a
--                  photo deletes its row.
--   users.bio      a short "about me" a player writes for their profile. users.profile_picture (already there, filled
--                  by Google sign-in) now also holds the address of an uploaded photo.
--   adverts        posts by venue owners, shown to players between two dates once an admin approves them. Editing an
--                  approved post sends it back for approval, so players never see text nobody checked.
BEGIN;

CREATE TABLE IF NOT EXISTS public.media_images (
  image_id   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id   bigint NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('avatar', 'advert')),
  bytes      bytea NOT NULL,
  mime       text NOT NULL CHECK (mime IN ('image/png', 'image/jpeg', 'image/webp')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_media_images_owner ON public.media_images (owner_id, kind);

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS bio varchar(300);

CREATE TABLE IF NOT EXISTS public.adverts (
  advert_id   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  author_id   bigint NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
  ground_id   bigint REFERENCES public.grounds(ground_id) ON DELETE CASCADE,
  title       varchar(80) NOT NULL,
  body        varchar(400) NOT NULL,
  image_id    uuid REFERENCES public.media_images(image_id) ON DELETE SET NULL,
  link_url    varchar(300),
  starts_on   date NOT NULL,
  ends_on     date NOT NULL,
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')),
  reason      varchar(500),
  decided_by  bigint REFERENCES public.users(user_id) ON DELETE SET NULL,
  decided_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT adverts_dates CHECK (ends_on >= starts_on)
);
CREATE INDEX IF NOT EXISTS idx_adverts_author ON public.adverts (author_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_adverts_running ON public.adverts (status, starts_on, ends_on);

ALTER TABLE public.media_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.adverts ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public.media_images, public.adverts FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON public.media_images, public.adverts FROM authenticated;
  END IF;
END $$;

COMMIT;
