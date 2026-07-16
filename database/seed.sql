DELETE FROM tests WHERE slug IN ('test-calon-karyawan', 'test-warna');

INSERT INTO tests (title, slug, description, duration_minutes, access_code, access_code_refreshed_at, is_active)
VALUES
  ('SOAL TEST CALON KARYAWAN', 'test-calon-karyawan', 'Template digital dari STOP-FMHRD-01-03. Soal dapat diubah dari halaman admin.', 60, LPAD(FLOOR(RAND() * 1000000), 6, '0'), CURRENT_TIMESTAMP, 1),
  ('SOAL TEST WARNA', 'test-warna', 'Test angka di dalam warna berdasarkan sheet kedua pada file Excel.', 30, LPAD(FLOOR(RAND() * 1000000), 6, '0'), CURRENT_TIMESTAMP, 1);

SET @main_test_id = (SELECT id FROM tests WHERE slug = 'test-calon-karyawan');
SET @color_test_id = (SELECT id FROM tests WHERE slug = 'test-warna');

INSERT INTO sections (test_id, title, instructions, points, sort_order)
VALUES (@main_test_id, 'I. Konversi satuan', 'Isilah titik-titik di bawah ini.', 20, 10);
SET @section_unit = LAST_INSERT_ID();

INSERT INTO questions (section_id, type, prompt, points, answer_key, sort_order)
VALUES
  (@section_unit, 'short_text', '1. 50 cm = ... mm', 2, '500', 10),
  (@section_unit, 'short_text', '2. 150 mm = ... cm', 2, '15', 20),
  (@section_unit, 'short_text', '3. 60 mm + 0,5 mm = ... mm', 2, '60,5|60.5', 30),
  (@section_unit, 'short_text', '4. 100 mm - 5 mm = ... mm', 2, '95', 40),
  (@section_unit, 'short_text', '5. 70 cm + 20 cm + 100 mm = ... mm', 2, '1000|1.000', 50),
  (@section_unit, 'short_text', '6. 1,25 mm + 0,5 mm = ... mm', 2, '1,75|1.75', 60),
  (@section_unit, 'short_text', '7. 1.050 mm + 1.200 mm = ... mm', 2, '2250|2.250', 70),
  (@section_unit, 'short_text', '8. 10 mm + 0,5 mm = ... mm', 2, '10,5|10.5', 80),
  (@section_unit, 'short_text', '9. 1.500 mm + 10 cm = ... mm', 2, '1600|1.600', 90),
  (@section_unit, 'short_text', '10. Berapakah angka di antara 50 mm +/- 5 mm?', 2, '45 s/d 55|45-55|45 sampai 55|45 sd 55', 100);

INSERT INTO sections (test_id, title, instructions, points, sort_order)
VALUES (@main_test_id, 'II. Warna ke Bahasa Inggris', 'Tuliskan nama warna berikut dengan Bahasa Inggris.', 20, 20);
SET @section_color_en = LAST_INSERT_ID();

INSERT INTO questions (section_id, type, prompt, config_json, points, answer_key, sort_order)
VALUES
  (@section_color_en, 'color_swatch', '1. Tuliskan warna berikut dalam Bahasa Inggris.', '{"colors":["#ff0000","#ffffff"],"layout":"stacked"}', 2, 'red white|red-white|red, white', 10),
  (@section_color_en, 'color_swatch', '2. Tuliskan warna berikut dalam Bahasa Inggris.', '{"colors":["#00b050","#ffffff"],"layout":"stacked"}', 2, 'green white|green-white|green, white', 20),
  (@section_color_en, 'color_swatch', '3. Tuliskan warna berikut dalam Bahasa Inggris.', '{"colors":["#7030a0","#ffff00"],"layout":"stacked"}', 2, 'violet yellow|purple yellow|violet-yellow|purple-yellow', 30),
  (@section_color_en, 'color_swatch', '4. Tuliskan warna berikut dalam Bahasa Inggris.', '{"colors":["#ffffff","#111111"],"layout":"stacked"}', 2, 'white black|white-black|white, black', 40),
  (@section_color_en, 'color_swatch', '5. Tuliskan warna berikut dalam Bahasa Inggris.', '{"colors":["#0070c0","#f4b183"],"layout":"stacked"}', 2, 'blue orange|blue-orange|blue, orange', 50),
  (@section_color_en, 'color_swatch', '6. Tuliskan warna berikut dalam Bahasa Inggris.', '{"colors":["#c00000","#f4b183"],"layout":"stacked"}', 2, 'dark red orange|red orange|dark red-orange', 60),
  (@section_color_en, 'color_swatch', '7. Tuliskan warna berikut dalam Bahasa Inggris.', '{"colors":["#ffff00","#0070c0"],"layout":"stacked"}', 2, 'yellow blue|yellow-blue|yellow, blue', 70),
  (@section_color_en, 'color_swatch', '8. Tuliskan warna berikut dalam Bahasa Inggris.', '{"colors":["#7030a0","#ffff00"],"layout":"stacked"}', 2, 'violet yellow|purple yellow|violet-yellow|purple-yellow', 80),
  (@section_color_en, 'color_swatch', '9. Tuliskan warna berikut dalam Bahasa Inggris.', '{"colors":["#00b0f0"],"layout":"single"}', 2, 'light blue|sky blue', 90),
  (@section_color_en, 'color_swatch', '10. Tuliskan warna berikut dalam Bahasa Inggris.', '{"colors":["#00b0f0","#ffffff"],"layout":"stacked"}', 2, 'light blue white|sky blue white|light blue-white', 100);

INSERT INTO sections (test_id, title, instructions, points, sort_order)
VALUES (@main_test_id, 'III. Terjemahkan warna ke Bahasa Indonesia', 'Terjemahkan warna berikut ke Bahasa Indonesia.', 20, 30);
SET @section_color_id = LAST_INSERT_ID();

INSERT INTO questions (section_id, type, prompt, points, answer_key, sort_order)
VALUES
  (@section_color_id, 'short_text', '1. Dark Green', 2, 'hijau tua', 10),
  (@section_color_id, 'short_text', '2. Pink', 2, 'merah muda|pink', 20),
  (@section_color_id, 'short_text', '3. Blue - White', 2, 'biru putih|biru-putih|biru - putih', 30),
  (@section_color_id, 'short_text', '4. Red', 2, 'merah', 40),
  (@section_color_id, 'short_text', '5. Orange', 2, 'oranye|orange|jingga', 50),
  (@section_color_id, 'short_text', '6. Violet', 2, 'ungu|violet', 60),
  (@section_color_id, 'short_text', '7. Light Green', 2, 'hijau muda', 70),
  (@section_color_id, 'short_text', '8. Dark Brown', 2, 'cokelat tua|coklat tua', 80),
  (@section_color_id, 'short_text', '9. White', 2, 'putih', 90),
  (@section_color_id, 'short_text', '10. Chocolate', 2, 'cokelat|coklat', 100);

INSERT INTO sections (test_id, title, instructions, points, sort_order)
VALUES (@main_test_id, 'IV. Angka di dalam warna', 'Isilah angka yang terlihat di dalam gambar warna.', 40, 40);
SET @section_ishihara = LAST_INSERT_ID();

INSERT INTO questions (section_id, type, prompt, image_url, points, answer_key, sort_order)
VALUES
  (@section_ishihara, 'image_text', '1. Angka pada gambar', '/assets/excel/image2.png', 4, '12', 10),
  (@section_ishihara, 'image_text', '2. Angka pada gambar', '/assets/excel/image3.png', 4, '74', 20),
  (@section_ishihara, 'image_text', '3. Angka pada gambar', '/assets/excel/image4.png', 4, '6', 30),
  (@section_ishihara, 'image_text', '4. Angka pada gambar', '/assets/excel/image5.png', 4, '12', 40),
  (@section_ishihara, 'image_text', '5. Angka pada gambar', '/assets/excel/image6.png', 4, '29', 50),
  (@section_ishihara, 'image_text', '6. Angka pada gambar', '/assets/excel/image11.png', 4, '57', 60),
  (@section_ishihara, 'image_text', '7. Angka pada gambar', '/assets/excel/image7.png', 4, '7', 70),
  (@section_ishihara, 'image_text', '8. Angka pada gambar', '/assets/excel/image8.png', 4, '13', 80),
  (@section_ishihara, 'image_text', '9. Angka pada gambar', '/assets/excel/image9.png', 4, '5', 90),
  (@section_ishihara, 'image_text', '10. Angka pada gambar', '/assets/excel/image10.png', 4, '16', 100);

INSERT INTO sections (test_id, title, instructions, points, sort_order)
VALUES (@color_test_id, 'V. Angka di dalam warna', 'Isilah angka yang terlihat di dalam gambar warna.', 40, 10);
SET @section_color_only = LAST_INSERT_ID();

INSERT INTO questions (section_id, type, prompt, image_url, points, answer_key, sort_order)
VALUES
  (@section_color_only, 'image_text', '1. Angka pada gambar', '/assets/excel/image2.png', 3.33, '12', 10),
  (@section_color_only, 'image_text', '2. Angka pada gambar', '/assets/excel/image3.png', 3.33, '74', 20),
  (@section_color_only, 'image_text', '3. Angka pada gambar', '/assets/excel/image4.png', 3.33, '6', 30),
  (@section_color_only, 'image_text', '4. Angka pada gambar', '/assets/excel/image5.png', 3.33, '12', 40),
  (@section_color_only, 'image_text', '5. Angka pada gambar', '/assets/excel/image6.png', 3.33, '29', 50),
  (@section_color_only, 'image_text', '6. Angka pada gambar', '/assets/excel/image11.png', 3.33, '57', 60),
  (@section_color_only, 'image_text', '7. Angka pada gambar', '/assets/excel/image7.png', 3.33, '7', 70),
  (@section_color_only, 'image_text', '8. Angka pada gambar', '/assets/excel/image8.png', 3.33, '13', 80),
  (@section_color_only, 'image_text', '9. Angka pada gambar', '/assets/excel/image9.png', 3.33, '5', 90),
  (@section_color_only, 'image_text', '10. Angka pada gambar', '/assets/excel/image10.png', 3.33, '16', 100),
  (@section_color_only, 'image_text', '11. Angka pada gambar', '/assets/excel/image12.png', 3.33, '21', 110),
  (@section_color_only, 'image_text', '12. Angka pada gambar', '/assets/excel/image13.png', 3.33, '3', 120);
