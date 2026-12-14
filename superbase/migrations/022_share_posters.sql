-- ============================================================================
-- Migration 022: 4K posters next to the link-preview pictures.
--
-- The editor now draws two files for a published solution: the 1280×720
-- JPEG a shared link previews with (migration 012) and a 3840×2160 WebP
-- that the Solution screen's Poster button downloads (about 240 kB). Both go
-- into the public "share-cards" bucket, which took JPEG only.
--
-- problem_solutions.share gets one more field, "poster" (the WebP's name, or
-- null when the editor's browser can't write WebP); it is jsonb, so there is
-- no column to add.
--
-- Run before deploying the solutions-admin that stores posters. Safe to run
-- again.
-- ============================================================================

UPDATE storage.buckets
SET allowed_mime_types = ARRAY['image/jpeg', 'image/webp']
WHERE id = 'share-cards';
