-- Run this in the Supabase SQL editor. Adds an image column to
-- inventory_items -- now actually wired up: POST /inventory/{business_id}/
-- {inventory_id}/image (inventory.py) uploads to Storage and sets this.
-- Same pattern as businesses.logo_url: a plain public Storage URL, not the
-- image itself.
alter table inventory_items
  add column if not exists image_url text;

-- Also create a Storage bucket named "inventory-images" (Storage -> New
-- bucket in the dashboard, same as the existing "business-logos" bucket):
--   - Public bucket: on (so get_public_url() URLs are directly viewable)
--   - File size limit: 2MB
--   - Allowed MIME types: image/png, image/jpeg, image/webp
