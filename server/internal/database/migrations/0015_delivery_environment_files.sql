ALTER TABLE delivery_projects ADD COLUMN environment_files_json text NOT NULL DEFAULT '[]';
ALTER TABLE delivery_releases ADD COLUMN environment_files_json text NOT NULL DEFAULT '[]';
ALTER TABLE delivery_records ADD COLUMN environment_files_json text NOT NULL DEFAULT '[]';

UPDATE delivery_projects
SET environment_files_json = jsonb_build_array(environment_file)::text
WHERE coalesce(btrim(environment_file), '') <> '' AND environment_files_json = '[]';

UPDATE delivery_releases
SET environment_files_json = jsonb_build_array(environment_file)::text
WHERE coalesce(btrim(environment_file), '') <> '' AND environment_files_json = '[]';

UPDATE delivery_records
SET environment_files_json = jsonb_build_array(environment_file)::text
WHERE coalesce(btrim(environment_file), '') <> '' AND environment_files_json = '[]';
