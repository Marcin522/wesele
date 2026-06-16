-- Tabela zdjęć
CREATE TABLE IF NOT EXISTS photos (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
  name TEXT,
  file_path TEXT NOT NULL
);

-- Włączenie RLS
ALTER TABLE photos ENABLE ROW LEVEL SECURITY;

-- Polityki dostępu dla tabeli photos
CREATE POLICY "Wszyscy mogą czytać zdjęcia" ON photos FOR SELECT USING (true);
CREATE POLICY "Wszyscy mogą dodawać zdjęcia" ON photos FOR INSERT WITH CHECK (true);

-- Bucket Storage
INSERT INTO storage.buckets (id, name, public) 
VALUES ('photos', 'photos', true)
ON CONFLICT (id) DO UPDATE SET public = true;

-- Polityki dla Storage
CREATE POLICY "Publiczny odczyt zdjęć" ON storage.objects FOR SELECT USING (bucket_id = 'photos');
CREATE POLICY "Publiczne przesyłanie zdjęć" ON storage.objects FOR INSERT WITH CHECK (bucket_id = 'photos');
