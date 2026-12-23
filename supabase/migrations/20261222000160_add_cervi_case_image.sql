-- The pillow case's thumbnail: the picture beside "Sarung CerviCloud" on the public website.
UPDATE product_pack_sizes pps
SET image_url = v.image_url
FROM (VALUES
  ('Cervi-002', 'single', '/listings/cervi-002--single.webp')
) AS v(sku, pack_size, image_url)
WHERE pps.sku = v.sku AND pps.pack_size = v.pack_size AND pps.image_url IS NULL;
