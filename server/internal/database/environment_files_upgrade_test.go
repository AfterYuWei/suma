package database_test

import (
	"database/sql"
	"os"
	"strings"
	"testing"

	"github.com/suma/suma/server/internal/database"
	"github.com/suma/suma/server/internal/testutil"
)

func TestDeliveryEnvironmentFilesInitializeAndUpgradeRetainsData(t *testing.T) {
	for _, upgrade := range []bool{false, true} {
		name := "empty"
		if upgrade {
			name = "from-0014"
		}
		t.Run(name, func(t *testing.T) {
			dsn := testutil.DSN(t)
			conn, err := sql.Open("pgx", dsn)
			if err != nil {
				t.Fatal(err)
			}
			defer conn.Close()
			exec := func(query string) {
				t.Helper()
				if _, err := conn.Exec(query); err != nil {
					t.Fatal(err)
				}
			}
			var before string
			snapshot := func() string {
				t.Helper()
				var value string
				if err := conn.QueryRow(`SELECT jsonb_build_object(
					'projects',(SELECT jsonb_agg(to_jsonb(t)-'environment_files_json' ORDER BY id) FROM delivery_projects t),
					'releases',(SELECT jsonb_agg(to_jsonb(t)-'environment_files_json' ORDER BY id) FROM delivery_releases t),
					'records',(SELECT jsonb_agg(to_jsonb(t)-'environment_files_json' ORDER BY id) FROM delivery_records t)
				)::text`).Scan(&value); err != nil {
					t.Fatal(err)
				}
				return value
			}
			if upgrade {
				exec("CREATE TABLE schema_migrations (key varchar(128) PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now())")
				entries, err := os.ReadDir("migrations")
				if err != nil {
					t.Fatal(err)
				}
				for _, entry := range entries {
					if !strings.HasSuffix(entry.Name(), ".sql") || entry.Name() >= "0015" {
						continue
					}
					raw, err := os.ReadFile("migrations/" + entry.Name())
					if err != nil {
						t.Fatal(err)
					}
					exec(string(raw))
					if _, err := conn.Exec("INSERT INTO schema_migrations(key) VALUES($1)", entry.Name()); err != nil {
						t.Fatal(err)
					}
				}
				exec("INSERT INTO delivery_projects(id,name,deployment_name,git_clone_url,reconcile_mode,environment_file) VALUES(61,'with-env','with-env','https://example.test/a.git','manual','env/prod.env'),(62,'no-env','no-env','https://example.test/b.git','manual','')")
				exec("INSERT INTO delivery_releases(id,project_id,commit_sha,status,trigger_type,environment_file) VALUES(71,61,'abc','succeeded','manual','env/prod.env'),(72,62,'def','succeeded','manual','')")
				exec("INSERT INTO delivery_records(id,project_id,release_id,operation,status,snapshot_complete,environment_file,image_references) VALUES(81,61,71,'deploy','succeeded',true,'env/prod.env','[]'),(82,62,72,'deploy','succeeded',true,'','[]')")
				before = snapshot()
			}
			for range 2 {
				db, err := database.Open(dsn)
				if err != nil {
					t.Fatal(err)
				}
				pool, err := db.DB()
				if err != nil {
					t.Fatal(err)
				}
				defer pool.Close()
				if upgrade && snapshot() != before {
					t.Fatal("upgrade changed existing data")
				}
				if upgrade {
					var withEnv, withoutEnv database.DeliveryProject
					var rel database.DeliveryRelease
					var rec database.DeliveryRecord
					if err := db.First(&withEnv, 61).Error; err != nil {
						t.Fatal(err)
					}
					if err := db.First(&withoutEnv, 62).Error; err != nil {
						t.Fatal(err)
					}
					if err := db.First(&rel, 71).Error; err != nil {
						t.Fatal(err)
					}
					if err := db.First(&rec, 81).Error; err != nil {
						t.Fatal(err)
					}
					if withEnv.EnvironmentFilesJSON != `["env/prod.env"]` || withoutEnv.EnvironmentFilesJSON != "[]" {
						t.Fatalf("unexpected project backfill: with=%q without=%q", withEnv.EnvironmentFilesJSON, withoutEnv.EnvironmentFilesJSON)
					}
					if rel.EnvironmentFilesJSON != `["env/prod.env"]` || rec.EnvironmentFilesJSON != `["env/prod.env"]` {
						t.Fatalf("unexpected release/record backfill: rel=%q rec=%q", rel.EnvironmentFilesJSON, rec.EnvironmentFilesJSON)
					}
				}
			}
		})
	}
}
