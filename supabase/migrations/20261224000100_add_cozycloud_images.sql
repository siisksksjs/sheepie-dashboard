-- Listing thumbnails for the CozyCloud lumbar pillow. Only fills empty rows,
-- so an image uploaded from the Products screen is kept.
UPDATE product_pack_sizes AS p
SET image_url = v.image_url
FROM (VALUES
  ('Cozy-001', 'single', '/listings/cozy-001--single.webp'),
  ('Cozy-001', 'bundle_2', '/listings/cozy-001--bundle_2.webp'),
  ('Cozy-001', 'bundle_3', '/listings/cozy-001--bundle_3.webp'),
  ('Cozy-001', 'bundle_4', '/listings/cozy-001--bundle_4.webp')
) AS v(sku, pack_size, image_url)
WHERE p.sku = v.sku AND p.pack_size = v.pack_size AND p.image_url IS NULL;
