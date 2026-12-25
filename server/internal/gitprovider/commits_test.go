package gitprovider

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/suma/suma/server/internal/database"
)

func TestAdaptersListRefsIncludesCommits(t *testing.T) {
	now := time.Date(2026, 12, 25, 4, 0, 0, 0, time.UTC)

	t.Run("github", func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/app/installations/99/access_tokens":
				_ = json.NewEncoder(w).Encode(map[string]any{"token": "ghs_tok", "expires_at": now.Add(time.Hour)})
			case "/repos/octocat/infra":
				_ = json.NewEncoder(w).Encode(map[string]any{"default_branch": "main"})
			case "/repos/octocat/infra/branches":
				_ = json.NewEncoder(w).Encode([]map[string]any{{"name": "main"}})
			case "/repos/octocat/infra/tags":
				_ = json.NewEncoder(w).Encode([]map[string]any{{"name": "v1.0.0"}})
			case "/repos/octocat/infra/commits":
				_ = json.NewEncoder(w).Encode([]map[string]any{{
					"sha": "7a31f0c87aa1b2c3d4e5f60718293a4b5c6d7e8f",
					"commit": map[string]any{
						"message": "feat: add compose healthcheck\n\nmore details",
						"author":  map[string]any{"name": "octocat", "date": now},
					},
				}})
			default:
				http.NotFound(w, r)
			}
		}))
		defer server.Close()

		adapter := newGitHubAdapter(func(bool, bool, string) (*http.Client, error) { return server.Client(), nil })
		adapter.now = func() time.Time { return now }
		adapter.apiBase = server.URL
		installID := int64(99)
		conn := resolvedConnection{
			Row:        database.GitProviderConnection{ID: 1, InstallationID: &installID},
			App:        &database.GitProviderApp{AppID: 123},
			PrivateKey: generateTestRSAKeyPEM(t),
		}
		refs, err := adapter.ListRefs(context.Background(), conn, RemoteRepoRef{FullName: "octocat/infra"})
		if err != nil {
			t.Fatalf("github ListRefs: %v", err)
		}
		if len(refs.Commits) != 1 || refs.Commits[0].SHA != "7a31f0c87aa1b2c3d4e5f60718293a4b5c6d7e8f" || refs.Commits[0].ShortSHA != "7a31f0c8" || refs.Commits[0].Title != "feat: add compose healthcheck" || refs.Commits[0].Author != "octocat" {
			t.Fatalf("unexpected github commits: %+v", refs.Commits)
		}
	})

	t.Run("gitlab", func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/api/v4/projects/42":
				_ = json.NewEncoder(w).Encode(map[string]any{"default_branch": "main"})
			case "/api/v4/projects/42/repository/branches":
				_ = json.NewEncoder(w).Encode([]map[string]any{{"name": "main", "default": true}})
			case "/api/v4/projects/42/repository/tags":
				_ = json.NewEncoder(w).Encode([]map[string]any{{"name": "v2.0.0"}})
			case "/api/v4/projects/42/repository/commits":
				_ = json.NewEncoder(w).Encode([]map[string]any{{
					"id":            "c4e91b20a1f8e7d6c5b4a39281706f5e4d3c2b1a",
					"title":         "fix: pin redis digest",
					"author_name":   "ops",
					"authored_date": now,
				}})
			default:
				http.NotFound(w, r)
			}
		}))
		defer server.Close()

		adapter := newGitLabAdapter(func(bool, bool, string) (*http.Client, error) { return server.Client(), nil })
		conn := resolvedConnection{
			Row:   database.GitProviderConnection{BaseURL: server.URL},
			Token: "glpat-test",
		}
		refs, err := adapter.ListRefs(context.Background(), conn, RemoteRepoRef{RepoID: "42"})
		if err != nil {
			t.Fatalf("gitlab ListRefs: %v", err)
		}
		if len(refs.Commits) != 1 || refs.Commits[0].ShortSHA != "c4e91b20" || refs.Commits[0].Title != "fix: pin redis digest" || refs.Commits[0].Author != "ops" {
			t.Fatalf("unexpected gitlab commits: %+v", refs.Commits)
		}
	})

	t.Run("cnb", func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/yuwei/stacks":
				_ = json.NewEncoder(w).Encode(map[string]any{"default_branch": "main"})
			case "/yuwei/stacks/-/git/branches":
				_ = json.NewEncoder(w).Encode([]map[string]any{{"name": "main"}})
			case "/yuwei/stacks/-/git/tags":
				_ = json.NewEncoder(w).Encode([]map[string]any{{"name": "v0.1.0"}})
			case "/yuwei/stacks/-/git/commits":
				_ = json.NewEncoder(w).Encode([]map[string]any{{
					"sha": "9b204d7ef1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6",
					"commit": map[string]any{
						"message": "chore: update cnb stack\n\nbody",
						"author":  map[string]any{"name": "yuwei", "date": now},
					},
				}})
			default:
				http.NotFound(w, r)
			}
		}))
		defer server.Close()

		adapter := newCNBAdapter(func(bool, bool, string) (*http.Client, error) { return server.Client(), nil })
		adapter.apiBase = server.URL
		conn := resolvedConnection{Token: "cnb-test"}
		refs, err := adapter.ListRefs(context.Background(), conn, RemoteRepoRef{FullName: "yuwei/stacks"})
		if err != nil {
			t.Fatalf("cnb ListRefs: %v", err)
		}
		if len(refs.Commits) != 1 || refs.Commits[0].ShortSHA != "9b204d7e" || refs.Commits[0].Title != "chore: update cnb stack" || refs.Commits[0].Author != "yuwei" {
			t.Fatalf("unexpected cnb commits: %+v", refs.Commits)
		}
	})
}

func TestAdaptersReadFile(t *testing.T) {
	now := time.Date(2026, 12, 25, 4, 0, 0, 0, time.UTC)
	sample := "services:\n  app:\n    image: nginx:alpine\n"
	encoded := base64.StdEncoding.EncodeToString([]byte(sample))

	if _, err := normalizeRepoFilePath("../secrets.env"); err == nil {
		t.Fatal("expected parent path traversal to be rejected")
	}
	if _, err := normalizeRepoFilePath("/etc/passwd"); err == nil {
		t.Fatal("expected absolute path to be rejected")
	}

	t.Run("github", func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/app/installations/99/access_tokens":
				_ = json.NewEncoder(w).Encode(map[string]any{"token": "ghs_tok", "expires_at": now.Add(time.Hour)})
			case "/repos/octocat/infra/contents/deploy/compose.yaml":
				_ = json.NewEncoder(w).Encode(map[string]any{"type": "file", "encoding": "base64", "content": encoded})
			default:
				http.NotFound(w, r)
			}
		}))
		defer server.Close()

		adapter := newGitHubAdapter(func(bool, bool, string) (*http.Client, error) { return server.Client(), nil })
		adapter.apiBase = server.URL
		adapter.now = func() time.Time { return now }
		installID := int64(99)
		conn := resolvedConnection{
			Row:        database.GitProviderConnection{ID: 1, InstallationID: &installID},
			App:        &database.GitProviderApp{AppID: 123},
			PrivateKey: generateTestRSAKeyPEM(t),
		}
		got, err := adapter.ReadFile(context.Background(), conn, RemoteRepoRef{FullName: "octocat/infra"}, "main", "deploy/compose.yaml")
		if err != nil || got.Content != sample || got.Path != "deploy/compose.yaml" {
			t.Fatalf("unexpected github ReadFile: %v %+v", err, got)
		}
		if _, err := adapter.ReadFile(context.Background(), conn, RemoteRepoRef{FullName: "octocat/infra"}, "main", "missing.yml"); !errors.Is(err, ErrFileNotFound) {
			t.Fatalf("expected ErrFileNotFound, got %v", err)
		}
	})

	t.Run("gitlab", func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.RawPath == "/api/v4/projects/42/repository/files/deploy%2Fcompose.yaml/raw" || r.URL.Path == "/api/v4/projects/42/repository/files/deploy/compose.yaml/raw" {
				_, _ = w.Write([]byte(sample))
				return
			}
			http.NotFound(w, r)
		}))
		defer server.Close()

		adapter := newGitLabAdapter(func(bool, bool, string) (*http.Client, error) { return server.Client(), nil })
		conn := resolvedConnection{Row: database.GitProviderConnection{BaseURL: server.URL}, Token: "glpat-test"}
		got, err := adapter.ReadFile(context.Background(), conn, RemoteRepoRef{RepoID: "42"}, "main", "deploy/compose.yaml")
		if err != nil || got.Content != sample {
			t.Fatalf("unexpected gitlab ReadFile: %v %+v", err, got)
		}
	})

	t.Run("cnb", func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/yuwei/stacks/-/git/contents/deploy/compose.yaml" {
				_ = json.NewEncoder(w).Encode(map[string]any{"type": "file", "encoding": "base64", "content": encoded})
				return
			}
			http.NotFound(w, r)
		}))
		defer server.Close()

		adapter := newCNBAdapter(func(bool, bool, string) (*http.Client, error) { return server.Client(), nil })
		adapter.apiBase = server.URL
		conn := resolvedConnection{Token: "cnb-test"}
		got, err := adapter.ReadFile(context.Background(), conn, RemoteRepoRef{FullName: "yuwei/stacks"}, "main", "deploy/compose.yaml")
		if err != nil || got.Content != sample {
			t.Fatalf("unexpected cnb ReadFile: %v %+v", err, got)
		}
	})
}
