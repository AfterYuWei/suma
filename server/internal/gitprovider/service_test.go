package gitprovider

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/suma/suma/server/internal/config"
	"github.com/suma/suma/server/internal/database"
	"github.com/suma/suma/server/internal/outbound"
	"github.com/suma/suma/server/internal/secret"
	settingsService "github.com/suma/suma/server/internal/settings"
	"github.com/suma/suma/server/internal/testutil"
)

func generateTestRSAKeyPEM(t *testing.T) string {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	return string(pem.EncodeToMemory(&pem.Block{
		Type:  "RSA PRIVATE KEY",
		Bytes: x509.MarshalPKCS1PrivateKey(key),
	}))
}

func TestNormalizeBaseURLAndHostMatching(t *testing.T) {
	if _, allowHTTP, err := normalizeBaseURL(ProviderGitLab, "http://10.0.0.12:8929/"); err != nil || !allowHTTP {
		t.Fatalf("expected http self-hosted GitLab to be allowed, err=%v allowHTTP=%v", err, allowHTTP)
	}
	if _, _, err := normalizeBaseURL(ProviderGitLab, "http://gitlab.com"); err == nil {
		t.Fatal("expected http://gitlab.com to be rejected")
	}
	if _, _, err := normalizeBaseURL(ProviderCNB, "http://api.cnb.cool"); err == nil {
		t.Fatal("expected http CNB URL to be rejected")
	}
	glConn := database.GitProviderConnection{ProviderType: ProviderGitLab, BaseURL: "http://10.0.0.12:8929"}
	allowHTTP, err := ValidateCloneURLForConnection(glConn, "http://10.0.0.12:8929/team/app.git")
	if err != nil || !allowHTTP {
		t.Fatalf("expected matching HTTP GitLab clone URL to pass, err=%v allowHTTP=%v", err, allowHTTP)
	}
	if _, err := ValidateCloneURLForConnection(glConn, "https://10.0.0.12:8929/team/app.git"); err == nil {
		t.Fatal("expected scheme mismatch to fail")
	}
	if _, err := ValidateCloneURLForConnection(glConn, "http://evil.example/team/app.git"); err == nil {
		t.Fatal("expected host mismatch to fail")
	}
	ghConn := database.GitProviderConnection{ProviderType: ProviderGitHub, BaseURL: DefaultGitHubWeb}
	if _, err := ValidateCloneURLForConnection(ghConn, "http://github.com/org/repo.git"); err == nil {
		t.Fatal("expected HTTP GitHub clone URL to fail")
	}
	if _, err := ValidateCloneURLForConnection(ghConn, "https://evil.example/org/repo.git"); err == nil {
		t.Fatal("expected mismatched GitHub host to fail")
	}
}

func TestClassifyDiscoveredPathsFiltersComposeAndEnv(t *testing.T) {
	found := classifyDiscoveredPaths([]string{
		"README.md",
		"compose.yml",
		"deploy/docker-compose.prod.yaml",
		"a/b/c/d/compose.yml",
		".env.example",
		"deploy/.env.staging",
	}, false)
	if len(found.ComposeFiles) != 2 || found.ComposeFiles[0] != "compose.yml" || found.ComposeFiles[1] != "deploy/docker-compose.prod.yaml" {
		t.Fatalf("unexpected compose files: %#v", found.ComposeFiles)
	}
	if len(found.EnvironmentFiles) != 2 || found.EnvironmentFiles[0] != ".env.example" || found.EnvironmentFiles[1] != "deploy/.env.staging" {
		t.Fatalf("unexpected env files: %#v", found.EnvironmentFiles)
	}
}

func TestGitHubManifestOneTimeStateAndInstallationTokenCache(t *testing.T) {
	dsn := testutil.DSN(t)
	db, err := database.Open(dsn)
	if err != nil {
		t.Fatal(err)
	}
	pool, _ := db.DB()
	defer pool.Close()

	store, err := secret.Open(t.TempDir() + "/secret.key")
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&database.Node{ID: "local", Name: "Local", ConnectionType: "unix", Endpoint: "unix:///var/run/docker.sock", Enabled: true}).Error; err != nil {
		t.Fatal(err)
	}
	settings := settingsService.NewService(db, config.Config{BrowserOrigin: "https://suma.example.test"})
	if err := settings.LoadSecurity(context.Background()); err != nil {
		t.Fatal(err)
	}

	pemKey := generateTestRSAKeyPEM(t)
	var tokenCalls atomic.Int32
	ghServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/app-manifests/test-code/conversions":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"id":       12345,
				"slug":     "suma-gitops-test",
				"name":     "SUMA-GitOps-test",
				"html_url": "https://github.com/apps/suma-gitops-test",
				"pem":      pemKey,
				"owner":    map[string]any{"login": "octocat", "type": "User"},
			})
		case r.Method == http.MethodGet && r.URL.Path == "/app/installations/999":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"id":      999,
				"account": map[string]any{"id": 77, "login": "octocat", "type": "User"},
			})
		case r.Method == http.MethodPost && r.URL.Path == "/app/installations/999/access_tokens":
			tokenCalls.Add(1)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"token":      "ghs_test_installation_token",
				"expires_at": time.Now().UTC().Add(time.Hour),
			})
		case r.Method == http.MethodGet && r.URL.Path == "/installation/repositories":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"total_count": 1,
				"repositories": []map[string]any{{
					"id":             501,
					"name":           "infra",
					"full_name":      "octocat/infra",
					"clone_url":      "https://github.com/octocat/infra.git",
					"html_url":       "https://github.com/octocat/infra",
					"default_branch": "main",
					"private":        true,
					"owner":          map[string]any{"login": "octocat"},
				}},
			})
		case r.Method == http.MethodGet && r.URL.Path == "/repos/octocat/infra":
			_ = json.NewEncoder(w).Encode(map[string]any{"default_branch": "main"})
		case r.Method == http.MethodGet && r.URL.Path == "/repos/octocat/infra/branches":
			_ = json.NewEncoder(w).Encode([]map[string]any{{"name": "main"}})
		case r.Method == http.MethodGet && r.URL.Path == "/repos/octocat/infra/tags":
			_ = json.NewEncoder(w).Encode([]map[string]any{{"name": "v1.0.0"}})
		case r.Method == http.MethodGet && r.URL.Path == "/repos/octocat/infra/commits":
			_ = json.NewEncoder(w).Encode([]map[string]any{{
				"sha": "7a31f0c87aa1b2c3d4e5f60718293a4b5c6d7e8f",
				"commit": map[string]any{
					"message": "feat: add compose healthcheck\n\nmore details",
					"author":  map[string]any{"name": "octocat"},
				},
			}})
		case r.Method == http.MethodGet && r.URL.Path == "/repos/octocat/infra/git/trees/main":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"truncated": false,
				"tree": []map[string]any{
					{"path": "compose.yaml", "type": "blob"},
					{"path": ".env.example", "type": "blob"},
				},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer ghServer.Close()

	svc := NewService(db, store, settings)
	svc.github.apiBase = ghServer.URL
	svc.github.httpFactory = func(bool, bool, string) (*http.Client, error) { return ghServer.Client(), nil }

	started, err := svc.StartGitHubManifest(context.Background(), 1, ManifestStartInput{Name: "My GitHub", AuthorizedNodeIDs: []string{"local"}})
	if err != nil {
		t.Fatalf("StartGitHubManifest: %v", err)
	}
	if !strings.Contains(started.Manifest, `"active":false`) || !strings.Contains(started.Manifest, `"contents":"read"`) {
		t.Fatalf("manifest missing read-only / webhook-disabled settings: %s", started.Manifest)
	}
	parsedAction, err := url.Parse(started.ActionURL)
	if err != nil {
		t.Fatal(err)
	}
	manifestState := parsedAction.Query().Get("state")

	// Cross-user consumption must be rejected.
	if _, _, err := svc.CompleteGitHubManifest(context.Background(), 2, manifestState, "test-code"); err == nil {
		t.Fatal("expected cross-user state consumption to fail")
	}
	installRedirect, appRow, err := svc.CompleteGitHubManifest(context.Background(), 1, manifestState, "test-code")
	if err != nil || appRow.AppID != 12345 {
		t.Fatalf("CompleteGitHubManifest failed: %v %+v", err, appRow)
	}
	// Replay must fail.
	if _, _, err := svc.CompleteGitHubManifest(context.Background(), 1, manifestState, "test-code"); err == nil {
		t.Fatal("expected replayed manifest state to fail")
	}

	parsedInstall, err := url.Parse(installRedirect)
	if err != nil {
		t.Fatal(err)
	}
	installState := parsedInstall.Query().Get("state")
	conn, err := svc.CompleteGitHubInstall(context.Background(), 1, installState, 999)
	if err != nil {
		t.Fatalf("CompleteGitHubInstall: %v", err)
	}
	if conn.ExternalAccountLogin != "octocat" || len(conn.AuthorizedNodeIDs) != 1 {
		t.Fatalf("unexpected GitHub connection: %+v", conn)
	}

	page, err := svc.ListRepositories(context.Background(), conn.ID, RepoQuery{Page: 1, PerPage: 20})
	if err != nil || len(page.Items) != 1 || page.Items[0].FullName != "octocat/infra" {
		t.Fatalf("unexpected repos: %v %+v", err, page)
	}
	refs, err := svc.ListRefs(context.Background(), conn.ID, RemoteRepoRef{FullName: "octocat/infra"})
	if err != nil || len(refs.Commits) != 1 || refs.Commits[0].ShortSHA != "7a31f0c8" || refs.Commits[0].Title != "feat: add compose healthcheck" {
		t.Fatalf("unexpected GitHub refs/commits: %v %+v", err, refs)
	}
	discovery, err := svc.DetectComposeFiles(context.Background(), conn.ID, RemoteRepoRef{FullName: "octocat/infra"}, "main")
	if err != nil || len(discovery.ComposeFiles) != 1 || discovery.ComposeFiles[0] != "compose.yaml" {
		t.Fatalf("unexpected discovery: %v %+v", err, discovery)
	}
	cred, err := svc.ResolveCloneCredential(context.Background(), conn.ID, []string{"local"}, "https://github.com/octocat/infra.git")
	if err != nil || cred.Username != "x-access-token" || cred.Secret != "ghs_test_installation_token" || cred.AllowHTTP {
		t.Fatalf("unexpected clone credential: %v %+v", err, cred)
	}
	if tokenCalls.Load() != 1 {
		t.Fatalf("expected installation token to be cached across calls, got %d requests", tokenCalls.Load())
	}
}

func TestGitLabHTTPAndCustomCAAndCNBAdapters(t *testing.T) {
	dsn := testutil.DSN(t)
	db, err := database.Open(dsn)
	if err != nil {
		t.Fatal(err)
	}
	pool, _ := db.DB()
	defer pool.Close()
	store, err := secret.Open(t.TempDir() + "/secret.key")
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&database.Node{ID: "local", Name: "Local", ConnectionType: "unix", Endpoint: "unix:///var/run/docker.sock", Enabled: true}).Error; err != nil {
		t.Fatal(err)
	}

	// Self-hosted HTTP GitLab server simulating internal http_url_to_repo rewrite.
	glHTTP := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("PRIVATE-TOKEN") != "glpat-http-secret" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/api/v4/user":
			_ = json.NewEncoder(w).Encode(map[string]any{"id": 9, "username": "ops"})
		case "/api/v4/projects":
			_ = json.NewEncoder(w).Encode([]map[string]any{{
				"id":                  42,
				"name":                "edge-stack",
				"path_with_namespace": "infra/edge-stack",
				"http_url_to_repo":    "http://gitlab-internal/infra/edge-stack.git",
				"default_branch":      "main",
				"visibility":          "private",
			}})
		case "/api/v4/projects/42":
			_ = json.NewEncoder(w).Encode(map[string]any{"default_branch": "main"})
		case "/api/v4/projects/42/repository/branches":
			_ = json.NewEncoder(w).Encode([]map[string]any{{"name": "main", "default": true}})
		case "/api/v4/projects/42/repository/tags":
			_ = json.NewEncoder(w).Encode([]map[string]any{{"name": "v2.0.0"}})
		case "/api/v4/projects/42/repository/commits":
			_ = json.NewEncoder(w).Encode([]map[string]any{{
				"id":          "c4e91b20a1f8e7d6c5b4a39281706f5e4d3c2b1a",
				"title":       "fix: pin redis digest",
				"author_name": "ops",
			}})
		default:
			http.NotFound(w, r)
		}
	}))
	defer glHTTP.Close()

	// Self-hosted HTTPS GitLab with custom CA.
	glHTTPS := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("PRIVATE-TOKEN") != "glpat-tls-secret" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		if r.URL.Path == "/api/v4/user" {
			_ = json.NewEncoder(w).Encode(map[string]any{"id": 10, "username": "secops"})
			return
		}
		http.NotFound(w, r)
	}))
	defer glHTTPS.Close()
	certPEM := string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: glHTTPS.Certificate().Raw}))

	svc := NewService(db, store, nil)
	svc.gitlab.httpFactory = outbound.ClientWithOptions

	// HTTP GitLab without AllowPrivate must be rejected by outbound SSRF guard on loopback.
	if _, err := svc.CreateTokenConnection(context.Background(), TokenConnectionInput{
		ProviderType: ProviderGitLab,
		Name:         "Blocked HTTP",
		BaseURL:      glHTTP.URL,
		Token:        "glpat-http-secret",
		AllowPrivate: false,
	}); err == nil {
		t.Fatal("expected loopback GitLab without allow_private to be rejected")
	}

	httpConn, err := svc.CreateTokenConnection(context.Background(), TokenConnectionInput{
		ProviderType:      ProviderGitLab,
		Name:              "LAN GitLab HTTP",
		BaseURL:           glHTTP.URL,
		Token:             "glpat-http-secret",
		AllowPrivate:      true,
		AuthorizedNodeIDs: []string{"local"},
	})
	if err != nil {
		t.Fatalf("CreateTokenConnection HTTP GitLab: %v", err)
	}
	repos, err := svc.ListRepositories(context.Background(), httpConn.ID, RepoQuery{})
	if err != nil || len(repos.Items) != 1 || repos.Items[0].CloneURL != glHTTP.URL+"/infra/edge-stack.git" {
		t.Fatalf("expected rewritten HTTP clone URL matching base_url, got %v %+v", err, repos)
	}
	glRefs, err := svc.ListRefs(context.Background(), httpConn.ID, RemoteRepoRef{RepoID: "42", FullName: "infra/edge-stack"})
	if err != nil || len(glRefs.Commits) != 1 || glRefs.Commits[0].ShortSHA != "c4e91b20" || glRefs.Commits[0].Title != "fix: pin redis digest" {
		t.Fatalf("unexpected GitLab refs/commits: %v %+v", err, glRefs)
	}
	material, err := svc.ResolveCloneCredential(context.Background(), httpConn.ID, []string{"local"}, repos.Items[0].CloneURL)
	if err != nil || !material.AllowHTTP || material.Username != "oauth2" || material.Secret != "glpat-http-secret" {
		t.Fatalf("unexpected HTTP GitLab material: %v %+v", err, material)
	}

	// HTTPS GitLab with custom CA succeeds.
	tlsConn, err := svc.CreateTokenConnection(context.Background(), TokenConnectionInput{
		ProviderType:      ProviderGitLab,
		Name:              "LAN GitLab HTTPS",
		BaseURL:           glHTTPS.URL,
		Token:             "glpat-tls-secret",
		AllowPrivate:      true,
		CustomCA:          certPEM,
		AuthorizedNodeIDs: []string{"local"},
	})
	if err != nil || !tlsConn.HasCustomCA {
		t.Fatalf("CreateTokenConnection HTTPS GitLab with custom CA: %v %+v", err, tlsConn)
	}

	// CNB adapter test.
	cnbServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer cnb-secret-token" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/user":
			_ = json.NewEncoder(w).Encode(map[string]any{"id": "u1", "username": "yuwei"})
		case "/user/repos":
			_ = json.NewEncoder(w).Encode([]map[string]any{{
				"id":             "r1",
				"name":           "stacks",
				"path":           "yuwei/stacks",
				"default_branch": "main",
				"visibility":     "private",
			}})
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
					"message": "chore: update cnb stack\n\nbody line",
					"author":  map[string]any{"name": "yuwei"},
				},
			}})
		case "/yuwei/stacks/-/git/contents":
			_ = json.NewEncoder(w).Encode([]map[string]any{
				{"name": "docker-compose.yml", "path": "docker-compose.yml", "type": "file"},
				{"name": "deploy", "path": "deploy", "type": "dir"},
			})
		case "/yuwei/stacks/-/git/contents/deploy":
			_ = json.NewEncoder(w).Encode([]map[string]any{
				{"name": "compose.prod.yaml", "path": "deploy/compose.prod.yaml", "type": "file"},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer cnbServer.Close()

	svc.cnb.apiBase = cnbServer.URL
	svc.cnb.httpFactory = func(bool, bool, string) (*http.Client, error) { return cnbServer.Client(), nil }
	cnbConn, err := svc.CreateTokenConnection(context.Background(), TokenConnectionInput{
		ProviderType:      ProviderCNB,
		Name:              "My CNB",
		Token:             "cnb-secret-token",
		AuthorizedNodeIDs: []string{"local"},
	})
	if err != nil || cnbConn.ExternalAccountLogin != "yuwei" {
		t.Fatalf("CreateTokenConnection CNB: %v %+v", err, cnbConn)
	}
	cnbRepos, err := svc.ListRepositories(context.Background(), cnbConn.ID, RepoQuery{})
	if err != nil || len(cnbRepos.Items) != 1 || cnbRepos.Items[0].CloneURL != "https://cnb.cool/yuwei/stacks.git" {
		t.Fatalf("unexpected CNB repos: %v %+v", err, cnbRepos)
	}
	cnbMat, err := svc.ResolveCloneCredential(context.Background(), cnbConn.ID, []string{"local"}, cnbRepos.Items[0].CloneURL)
	if err != nil || cnbMat.Username != "cnb" || cnbMat.Secret != "cnb-secret-token" || cnbMat.AllowHTTP {
		t.Fatalf("unexpected CNB clone credential: %v %+v", err, cnbMat)
	}
	cnbFound, err := svc.DetectComposeFiles(context.Background(), cnbConn.ID, RemoteRepoRef{FullName: "yuwei/stacks"}, "main")
	if err != nil || len(cnbFound.ComposeFiles) != 2 {
		t.Fatalf("unexpected CNB compose discovery: %v %+v", err, cnbFound)
	}
	cnbRefs, err := svc.ListRefs(context.Background(), cnbConn.ID, RemoteRepoRef{FullName: "yuwei/stacks"})
	if err != nil || len(cnbRefs.Commits) != 1 || cnbRefs.Commits[0].ShortSHA != "9b204d7e" || cnbRefs.Commits[0].Title != "chore: update cnb stack" {
		t.Fatalf("unexpected CNB refs/commits: %v %+v", err, cnbRefs)
	}
}
