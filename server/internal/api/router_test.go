package api

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha1"
	"encoding/base32"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/suma/suma/server/internal/testutil"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	dockercontainer "github.com/docker/docker/api/types/container"
	dockernetwork "github.com/docker/docker/api/types/network"
	"github.com/gin-gonic/gin"
	"github.com/suma/suma/server/internal/audit"
	"github.com/suma/suma/server/internal/auth"
	composeService "github.com/suma/suma/server/internal/compose"
	containerdomain "github.com/suma/suma/server/internal/container"
	credentialService "github.com/suma/suma/server/internal/credential"
	"github.com/suma/suma/server/internal/database"
	"github.com/suma/suma/server/internal/docker"
	gitService "github.com/suma/suma/server/internal/git"
	nodeService "github.com/suma/suma/server/internal/node"
	"github.com/suma/suma/server/internal/secret"
	"github.com/suma/suma/server/internal/task"
	"gorm.io/gorm"
)

type fakeEngine struct{ pingErr error }

func (f *fakeEngine) Ping(context.Context) error { return f.pingErr }
func (f *fakeEngine) Info(context.Context) (docker.Info, error) {
	return docker.Info{Name: "test-host", ServerVersion: "29.0"}, nil
}
func (f *fakeEngine) Close() error { return nil }

func testRouter(t *testing.T, engine docker.Engine) *gin.Engine {
	t.Helper()
	db, err := testutil.Open(t)
	if err != nil {
		t.Fatal(err)
	}
	return NewRouter(Dependencies{Engine: engine, Auth: auth.NewService(db, time.Hour), Audit: audit.NewService(db), Tasks: task.NewService(db)})
}

func TestHealth(t *testing.T) {
	response := httptest.NewRecorder()
	testRouter(t, &fakeEngine{}).ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/v1/health", nil))
	if response.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", response.Code, response.Body.String())
	}
}

func TestHealthDoesNotDependOnDocker(t *testing.T) {
	response := httptest.NewRecorder()
	testRouter(t, &fakeEngine{pingErr: context.DeadlineExceeded}).ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/v1/health", nil))
	if response.Code != http.StatusOK {
		t.Fatalf("expected control plane health 200, got %d", response.Code)
	}
}

func TestDockerInfoRequiresAuthentication(t *testing.T) {
	response := httptest.NewRecorder()
	testRouter(t, &fakeEngine{}).ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/v1/docker/info", nil))
	if response.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401, got %d", response.Code)
	}
}

func TestPasskeyLoginOptionsRequireSecureSameOrigin(t *testing.T) {
	router := testRouter(t, &fakeEngine{})

	request := httptest.NewRequest(http.MethodPost, "/api/v1/auth/passkey/options", nil)
	request.Header.Set("Origin", "https://example.com")
	response := httptest.NewRecorder()
	router.ServeHTTP(response, request)
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `"userVerification":"required"`) {
		t.Fatalf("secure passkey options: %d %s", response.Code, response.Body.String())
	}

	for _, origin := range []string{"", "http://example.com", "https://attacker.example"} {
		request = httptest.NewRequest(http.MethodPost, "/api/v1/auth/passkey/options", nil)
		request.Header.Set("Origin", origin)
		response = httptest.NewRecorder()
		router.ServeHTTP(response, request)
		if response.Code != http.StatusBadRequest {
			t.Fatalf("origin %q returned %d: %s", origin, response.Code, response.Body.String())
		}
	}
}

func TestGitDeliveryAPIsRequireAuthentication(t *testing.T) {
	router := testRouter(t, &fakeEngine{})
	requests := []struct {
		method string
		path   string
	}{
		{http.MethodGet, "/api/v1/credentials/git"},
		{http.MethodPost, "/api/v1/credentials/git"},
		{http.MethodGet, "/api/v1/credentials/registries"},
		{http.MethodPost, "/api/v1/credentials/registries"},
		{http.MethodPost, "/api/v1/credentials/registries/node-grants"},
		{http.MethodPost, "/api/v1/compose/batch"},
		{http.MethodGet, "/api/v1/delivery-projects"},
		{http.MethodPost, "/api/v1/delivery-projects"},
		{http.MethodGet, "/api/v1/delivery-projects/production/configuration"},
		{http.MethodGet, "/api/v1/delivery-projects/production/preview"},
		{http.MethodGet, "/api/v1/delivery-projects/production/environment"},
		{http.MethodPut, "/api/v1/delivery-projects/production/configuration"},
		{http.MethodPut, "/api/v1/delivery-projects/production/automation"},
		{http.MethodPost, "/api/v1/delivery-projects/production/sync"},
		{http.MethodGet, "/api/v1/delivery-projects/production/drift"},
		{http.MethodGet, "/api/v1/delivery-projects/production/releases"},
		{http.MethodPost, "/api/v1/delivery-projects/production/releases/1/reject"},
		{http.MethodPost, "/api/v1/delivery-projects/production/releases/1/deploy"},
		{http.MethodPost, "/api/v1/delivery-projects/production/releases/1/rollback"},
		{http.MethodPost, "/api/v1/delivery-projects/production/releases/1/remediations/retry-failed"},
		{http.MethodPost, "/api/v1/delivery-projects/production/releases/1/remediations/rollback-failed"},
	}
	for _, item := range requests {
		t.Run(item.method+" "+item.path, func(t *testing.T) {
			response := httptest.NewRecorder()
			router.ServeHTTP(response, httptest.NewRequest(item.method, item.path, nil))
			if response.Code != http.StatusUnauthorized {
				t.Fatalf("expected 401, got %d: %s", response.Code, response.Body.String())
			}
		})
	}
}

func TestLegacyGitCredentialRouteIsRemoved(t *testing.T) {
	response := httptest.NewRecorder()
	testRouter(t, &fakeEngine{}).ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/v1/git/credentials", nil))
	if response.Code != http.StatusNotFound {
		t.Fatalf("expected removed route to return 404, got %d: %s", response.Code, response.Body.String())
	}
}

func TestAuthenticationCenterCredentialHTTP(t *testing.T) {
	root := t.TempDir()
	db, err := testutil.Open(t)
	if err != nil {
		t.Fatal(err)
	}
	store, err := secret.Open(filepath.Join(root, "secret.key"))
	if err != nil {
		t.Fatal(err)
	}
	authService := auth.NewService(db, time.Hour)
	if _, err := authService.Initialize(context.Background(), "admin", "admin@example.test", "", "long-password"); err != nil {
		t.Fatal(err)
	}
	token, _, err := authService.Login(context.Background(), "admin", "long-password", "127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	router := NewRouter(Dependencies{Engine: &fakeEngine{}, Auth: authService, Audit: audit.NewService(db), Tasks: task.NewService(db), GitCredentials: gitService.NewCredentialService(db, store), RegistryCredentials: credentialService.NewRegistryService(db, store)})
	request := func(method, path, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.AddCookie(&http.Cookie{Name: sessionCookie, Value: token})
		req.Header.Set("Origin", "http://"+req.Host)
		response := httptest.NewRecorder()
		router.ServeHTTP(response, req)
		return response
	}
	gitCreated := request(http.MethodPost, "/api/v1/credentials/git", `{"name":"deploy","auth_type":"http_token","secret":"top-secret"}`)
	if gitCreated.Code != http.StatusCreated || strings.Contains(gitCreated.Body.String(), "top-secret") {
		t.Fatalf("Git credential response: %d %s", gitCreated.Code, gitCreated.Body.String())
	}
	registryCreated := request(http.MethodPost, "/api/v1/credentials/registries", `{"name":"registry","server_address":"registry.example.test:5000","auth_type":"basic","username":"robot","secret":"registry-secret"}`)
	if registryCreated.Code != http.StatusCreated || strings.Contains(registryCreated.Body.String(), "registry-secret") {
		t.Fatalf("registry credential response: %d %s", registryCreated.Code, registryCreated.Body.String())
	}
	var created struct {
		Data database.RegistryCredential `json:"data"`
	}
	if err := json.Unmarshal(registryCreated.Body.Bytes(), &created); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&database.Node{ID: "edge", Name: "Edge", ConnectionType: "unix", Endpoint: "unix:///edge", Enabled: true}).Error; err != nil {
		t.Fatal(err)
	}
	granted := request(http.MethodPost, "/api/v1/credentials/registries/node-grants", fmt.Sprintf(`{"grants":[{"credential_id":%d,"node_ids":["edge"]}]}`, created.Data.ID))
	if granted.Code != http.StatusOK {
		t.Fatalf("registry grant response: %d %s", granted.Code, granted.Body.String())
	}
	listed := request(http.MethodGet, "/api/v1/credentials/registries", "")
	if listed.Code != http.StatusOK || !strings.Contains(listed.Body.String(), "registry.example.test:5000") || !strings.Contains(listed.Body.String(), `"authorized_node_ids":["edge"]`) || strings.Contains(listed.Body.String(), "registry-secret") {
		t.Fatalf("registry list response: %d %s", listed.Code, listed.Body.String())
	}
	duplicate := request(http.MethodPost, "/api/v1/credentials/git", `{"name":"deploy","auth_type":"http_token","secret":"another"}`)
	if duplicate.Code != http.StatusUnprocessableEntity {
		t.Fatalf("duplicate name response: %d %s", duplicate.Code, duplicate.Body.String())
	}
}

func TestGitWebhookIsPublicButUnknownHookIsNotDisclosed(t *testing.T) {
	response := httptest.NewRecorder()
	testRouter(t, &fakeEngine{}).ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/api/v1/webhooks/git/github/unknown", bytes.NewBufferString(`{}`)))
	if response.Code != http.StatusNotFound {
		t.Fatalf("expected 404, got %d: %s", response.Code, response.Body.String())
	}
}

func TestUnknownAPIEndpointReturnsJSONInsteadOfSPA(t *testing.T) {
	response := httptest.NewRecorder()
	testRouter(t, &fakeEngine{}).ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/v1/not-a-real-endpoint", nil))
	if response.Code != http.StatusNotFound {
		t.Fatalf("expected 404, got %d: %s", response.Code, response.Body.String())
	}
	if contentType := response.Header().Get("Content-Type"); !strings.Contains(contentType, "application/json") {
		t.Fatalf("Content-Type = %q, want JSON", contentType)
	}
	var body envelope
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatalf("unknown API response is not JSON: %v; body=%s", err, response.Body.String())
	}
	if body.Code == 0 || body.Message != "API endpoint not found" {
		t.Fatalf("unknown API response = %#v", body)
	}
}

func TestTaskAndAuditNodeScopesAreIsolated(t *testing.T) {
	root := t.TempDir()
	db, err := testutil.Open(t)
	if err != nil {
		t.Fatal(err)
	}
	store, err := secret.Open(filepath.Join(root, "secret.key"))
	if err != nil {
		t.Fatal(err)
	}
	nodes, err := nodeService.NewService(db, store, "unix:///var/run/docker.sock")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = nodes.Close() })
	if err := db.Create(&database.Node{ID: "edge", Name: "Edge", ConnectionType: "unix", Endpoint: "unix:///edge.sock", TLSMode: "disabled", AllowedBindRootsJSON: "[]", Enabled: true}).Error; err != nil {
		t.Fatal(err)
	}
	rows := []database.Task{
		{ID: "task-local", Scope: task.ScopeNode, NodeID: "local", NodeName: "Local", Type: "container.restart", Name: "local", Status: task.StatusSuccess},
		{ID: "task-edge", Scope: task.ScopeNode, NodeID: "edge", NodeName: "Edge", Type: "container.restart", Name: "edge", Status: task.StatusSuccess},
		{ID: "task-control", Scope: task.ScopeControlPlane, Type: "cd.sync", Name: "control", Status: task.StatusSuccess},
	}
	if err := db.Create(&rows).Error; err != nil {
		t.Fatal(err)
	}
	audits := []database.AuditLog{
		{Scope: task.ScopeNode, NodeID: "local", NodeName: "Local", Action: "container.restart", Result: "success"},
		{Scope: task.ScopeNode, NodeID: "edge", NodeName: "Edge", Action: "container.restart", Result: "success"},
		{Scope: task.ScopeControlPlane, Action: "cd.sync", Result: "success"},
	}
	if err := db.Create(&audits).Error; err != nil {
		t.Fatal(err)
	}
	authService := auth.NewService(db, time.Hour)
	if _, err := authService.Initialize(context.Background(), "admin", "admin@example.test", "", "long-password"); err != nil {
		t.Fatal(err)
	}
	token, _, err := authService.Login(context.Background(), "admin", "long-password", "127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	tasks := task.NewService(db)
	router := NewRouter(Dependencies{Engine: &fakeEngine{}, Auth: authService, Audit: audit.NewService(db), Tasks: tasks, Nodes: nodes})
	request := func(path string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		req.AddCookie(&http.Cookie{Name: sessionCookie, Value: token})
		req.Header.Set("Origin", "http://"+req.Host)
		response := httptest.NewRecorder()
		router.ServeHTTP(response, req)
		return response
	}
	assertContains := func(path string, status int, included string, excluded ...string) {
		t.Helper()
		response := request(path)
		if response.Code != status || (included != "" && !strings.Contains(response.Body.String(), included)) {
			t.Fatalf("%s = %d %s", path, response.Code, response.Body.String())
		}
		for _, value := range excluded {
			if strings.Contains(response.Body.String(), value) {
				t.Fatalf("%s leaked %q: %s", path, value, response.Body.String())
			}
		}
	}
	assertContains("/api/v1/nodes/local/tasks", http.StatusOK, "task-local", "task-edge", "task-control")
	assertContains("/api/v1/nodes/local/tasks/task-edge", http.StatusNotFound, "")
	assertContains("/ws/nodes/local/tasks/task-edge", http.StatusNotFound, "")
	assertContains("/api/v1/nodes/missing/tasks", http.StatusNotFound, "")
	assertContains("/api/v1/tasks?node_id=missing", http.StatusNotFound, "")
	assertContains("/api/v1/tasks?scope=control_plane", http.StatusOK, "task-control", "task-local", "task-edge")
	assertContains("/api/v1/tasks?scope=all", http.StatusOK, "task-local")
	assertContains("/api/v1/nodes/local/audit-logs", http.StatusOK, "container.restart", "cd.sync")
	assertContains("/api/v1/audit-logs?scope=control_plane", http.StatusOK, "cd.sync", "container.restart")
}

func TestNodeGroupHTTPAndFleetFiltering(t *testing.T) {
	root := t.TempDir()
	db, err := testutil.Open(t)
	if err != nil {
		t.Fatal(err)
	}
	store, err := secret.Open(filepath.Join(root, "secret.key"))
	if err != nil {
		t.Fatal(err)
	}
	nodes, err := nodeService.NewService(db, store, "unix:///var/run/docker.sock")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = nodes.Close() })
	if err := db.Model(&database.Node{}).Where("id = ?", "local").Update("enabled", false).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&database.Node{ID: "orphan", Name: "Orphan", ConnectionType: "unix", Endpoint: "unix:///orphan.sock", TLSMode: "disabled", AllowedBindRootsJSON: "[]", Enabled: false}).Error; err != nil {
		t.Fatal(err)
	}
	authService := auth.NewService(db, time.Hour)
	if _, err := authService.Initialize(context.Background(), "admin", "admin@example.test", "", "long-password"); err != nil {
		t.Fatal(err)
	}
	token, _, err := authService.Login(context.Background(), "admin", "long-password", "127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	router := NewRouter(Dependencies{Engine: &fakeEngine{}, Auth: authService, Audit: audit.NewService(db), Tasks: task.NewService(db), Nodes: nodes})
	request := func(method, path, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.AddCookie(&http.Cookie{Name: sessionCookie, Value: token})
		req.Header.Set("Origin", "http://"+req.Host)
		response := httptest.NewRecorder()
		router.ServeHTTP(response, req)
		return response
	}

	created := request(http.MethodPost, "/api/v1/node-groups", `{"name":"Edge","description":"Remote engines"}`)
	if created.Code != http.StatusCreated || !strings.Contains(created.Body.String(), `"name":"Edge"`) {
		t.Fatalf("create group = %d %s", created.Code, created.Body.String())
	}
	groups, err := nodes.ListGroups(context.Background())
	if err != nil || len(groups) != 2 {
		t.Fatalf("groups = %#v, err = %v", groups, err)
	}
	var edge nodeService.GroupView
	for _, group := range groups {
		if group.Name == "Edge" {
			edge = group
		}
	}
	if edge.ID == 0 {
		t.Fatal("created Edge group not found")
	}
	if err := db.Create(&database.NodeGroupNode{GroupID: edge.ID, NodeID: "local"}).Error; err != nil {
		t.Fatal(err)
	}
	listed := request(http.MethodGet, "/api/v1/nodes", "")
	if listed.Code != http.StatusOK || !strings.Contains(listed.Body.String(), `"group_ids"`) {
		t.Fatalf("node group IDs = %d %s", listed.Code, listed.Body.String())
	}
	filtered := request(http.MethodGet, fmt.Sprintf("/api/v1/fleet/overview?group_id=%d", edge.ID), "")
	if filtered.Code != http.StatusOK || !strings.Contains(filtered.Body.String(), `"id":"local"`) || strings.Contains(filtered.Body.String(), `"id":"orphan"`) {
		t.Fatalf("group fleet = %d %s", filtered.Code, filtered.Body.String())
	}
	deleted := request(http.MethodDelete, fmt.Sprintf("/api/v1/node-groups/%d", edge.ID), "")
	if deleted.Code != http.StatusOK {
		t.Fatalf("delete group = %d %s", deleted.Code, deleted.Body.String())
	}
	var membershipCount int64
	if err := db.Model(&database.NodeGroupNode{}).Where("group_id = ?", edge.ID).Count(&membershipCount).Error; err != nil || membershipCount != 0 {
		t.Fatalf("deleted memberships = %d, err = %v", membershipCount, err)
	}
	var auditCount int64
	if err := db.Model(&database.AuditLog{}).Where("action IN ?", []string{"node_group.create", "node_group.delete"}).Count(&auditCount).Error; err != nil || auditCount != 2 {
		t.Fatalf("group audit count = %d, err = %v", auditCount, err)
	}

	t.Run("delete node with grants only after detaching CD", func(t *testing.T) {
		project := database.DeliveryProject{Name: "batch", DeploymentName: "batch"}
		if err := db.Create(&project).Error; err != nil {
			t.Fatal(err)
		}
		for _, id := range []string{"orphan", "local"} {
			for _, row := range []any{
				&database.DeliveryProjectNode{ProjectID: project.ID, NodeID: id},
				&database.DockerTLSCredentialNode{CredentialID: 1, NodeID: id},
				&database.GitCredentialNode{CredentialID: 1, NodeID: id},
				&database.RegistryCredentialNode{CredentialID: 1, NodeID: id},
			} {
				if err := db.Create(row).Error; err != nil {
					t.Fatal(err)
				}
			}
		}
		const path = "/api/v1/nodes/orphan"
		const revoke = "?revoke_grants=true"
		if res := request(http.MethodDelete, path+revoke, ""); res.Code != http.StatusConflict || !strings.Contains(res.Body.String(), `"projects":["batch"]`) {
			t.Fatalf("CD conflict = %d %s", res.Code, res.Body.String())
		}
		if err := db.Where("project_id = ? AND node_id = ?", project.ID, "orphan").Delete(&database.DeliveryProjectNode{}).Error; err != nil {
			t.Fatal(err)
		}
		if res := request(http.MethodDelete, path, ""); res.Code != http.StatusConflict {
			t.Fatalf("unconfirmed removal = %d", res.Code)
		}
		if res := request(http.MethodDelete, path+revoke, ""); res.Code != http.StatusOK {
			t.Fatalf("confirmed removal = %d %s", res.Code, res.Body.String())
		}
		for _, grant := range []any{&database.DockerTLSCredentialNode{}, &database.GitCredentialNode{}, &database.RegistryCredentialNode{}} {
			var ids []string
			if err := db.Model(grant).Where("credential_id = ?", 1).Pluck("node_id", &ids).Error; err != nil || len(ids) != 1 || ids[0] != "local" {
				t.Fatalf("%T retained nodes = %v, err = %v", grant, ids, err)
			}
		}
	})
}

func TestAuthenticationLifecycle(t *testing.T) {
	db, err := testutil.Open(t)
	if err != nil {
		t.Fatal(err)
	}
	authService := auth.NewService(db, time.Hour)
	setupToken, _, err := authService.PrepareSetup(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	router := NewRouter(Dependencies{Engine: &fakeEngine{}, Auth: authService, Audit: audit.NewService(db), Tasks: task.NewService(db)})
	initialize := httptest.NewRecorder()
	initializeRequest := httptest.NewRequest(http.MethodPost, "/api/v1/auth/initialize", bytes.NewBufferString(fmt.Sprintf(`{"setup_token":%q,"username":"admin","email":"admin@example.test","password":"long-password","confirm_password":"long-password"}`, setupToken)))
	initializeRequest.Header.Set("Origin", "http://example.com")
	initializeRequest.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(initialize, initializeRequest)
	if initialize.Code != http.StatusCreated {
		t.Fatalf("initialize: %d %s", initialize.Code, initialize.Body.String())
	}

	login := httptest.NewRecorder()
	loginRequest := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", bytes.NewBufferString(`{"username":"admin","password":"long-password"}`))
	loginRequest.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(login, loginRequest)
	if login.Code != http.StatusOK {
		t.Fatalf("login: %d %s", login.Code, login.Body.String())
	}
	cookies := login.Result().Cookies()
	if len(cookies) != 1 || !cookies[0].HttpOnly {
		t.Fatal("expected HttpOnly session cookie")
	}

	sessionRequest := httptest.NewRequest(http.MethodGet, "/api/v1/auth/session", nil)
	sessionRequest.AddCookie(cookies[0])
	session := httptest.NewRecorder()
	router.ServeHTTP(session, sessionRequest)
	if session.Code != http.StatusOK {
		t.Fatalf("session: %d %s", session.Code, session.Body.String())
	}

	logoutRequest := httptest.NewRequest(http.MethodPost, "/api/v1/auth/logout", nil)
	logoutRequest.AddCookie(cookies[0])
	logoutRequest.Header.Set("Origin", "http://"+logoutRequest.Host)
	logout := httptest.NewRecorder()
	router.ServeHTTP(logout, logoutRequest)
	if logout.Code != http.StatusOK {
		t.Fatalf("logout: %d", logout.Code)
	}

	invalidRequest := httptest.NewRequest(http.MethodGet, "/api/v1/auth/session", nil)
	invalidRequest.AddCookie(cookies[0])
	invalid := httptest.NewRecorder()
	router.ServeHTTP(invalid, invalidRequest)
	if invalid.Code != http.StatusUnauthorized {
		t.Fatalf("expected invalidated session, got %d", invalid.Code)
	}
}

func TestTwoFactorAuthenticationHTTP(t *testing.T) {
	root := t.TempDir()
	db, err := testutil.Open(t)
	if err != nil {
		t.Fatal(err)
	}
	store, err := secret.Open(filepath.Join(root, "secret.key"))
	if err != nil {
		t.Fatal(err)
	}
	authService := auth.NewService(db, time.Hour, store)
	user, err := authService.Initialize(context.Background(), "admin", "admin@example.test", "Operator", "long-password")
	if err != nil {
		t.Fatal(err)
	}
	token, _, err := authService.Login(context.Background(), "admin", "long-password", "127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	router := NewRouter(Dependencies{Engine: &fakeEngine{}, Auth: authService, Audit: audit.NewService(db), Tasks: task.NewService(db)})
	authenticatedRequest := func(method, path, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.AddCookie(&http.Cookie{Name: sessionCookie, Value: token})
		req.Header.Set("Origin", "http://"+req.Host)
		response := httptest.NewRecorder()
		router.ServeHTTP(response, req)
		return response
	}
	status := authenticatedRequest(http.MethodGet, "/api/v1/account/two-factor", "")
	if status.Code != http.StatusOK || !strings.Contains(status.Body.String(), `"enabled":false`) {
		t.Fatalf("initial status = %d %s", status.Code, status.Body.String())
	}
	wrongSetup := authenticatedRequest(http.MethodPost, "/api/v1/account/two-factor/setup", `{"current_password":"wrong-password"}`)
	if wrongSetup.Code != http.StatusForbidden {
		t.Fatalf("wrong setup password = %d %s", wrongSetup.Code, wrongSetup.Body.String())
	}
	setupResponse := authenticatedRequest(http.MethodPost, "/api/v1/account/two-factor/setup", `{"current_password":"long-password"}`)
	if setupResponse.Code != http.StatusOK || strings.Contains(setupResponse.Body.String(), "secret_cipher") {
		t.Fatalf("setup = %d %s", setupResponse.Code, setupResponse.Body.String())
	}
	var setupEnvelope struct {
		Data struct {
			Secret string `json:"secret"`
		} `json:"data"`
	}
	if err := json.Unmarshal(setupResponse.Body.Bytes(), &setupEnvelope); err != nil || setupEnvelope.Data.Secret == "" {
		t.Fatalf("decode setup: %v", err)
	}
	confirmationCode := testTOTPCode(t, setupEnvelope.Data.Secret, time.Now().Add(-30*time.Second))
	enabled := authenticatedRequest(http.MethodPost, "/api/v1/account/two-factor/enable", fmt.Sprintf(`{"code":%q}`, confirmationCode))
	if enabled.Code != http.StatusOK || !strings.Contains(enabled.Body.String(), "recovery_codes") || strings.Count(enabled.Body.String(), "-") < 10 {
		t.Fatalf("enable = %d %s", enabled.Code, enabled.Body.String())
	}
	login := httptest.NewRecorder()
	loginRequest := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", strings.NewReader(`{"username":"admin","password":"long-password"}`))
	loginRequest.Header.Set("Content-Type", "application/json")
	loginRequest.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(login, loginRequest)
	if login.Code != http.StatusOK || len(login.Result().Cookies()) != 0 || !strings.Contains(login.Body.String(), `"requires_two_factor":true`) {
		t.Fatalf("password challenge = %d %s cookies=%v", login.Code, login.Body.String(), login.Result().Cookies())
	}
	var loginEnvelope struct {
		Data struct {
			ChallengeToken string `json:"challenge_token"`
		} `json:"data"`
	}
	if err := json.Unmarshal(login.Body.Bytes(), &loginEnvelope); err != nil || loginEnvelope.Data.ChallengeToken == "" {
		t.Fatalf("decode login challenge: %v", err)
	}
	verificationCode := testTOTPCode(t, setupEnvelope.Data.Secret, time.Now())
	verify := httptest.NewRecorder()
	verifyRequest := httptest.NewRequest(http.MethodPost, "/api/v1/auth/two-factor", strings.NewReader(fmt.Sprintf(`{"challenge_token":%q,"code":%q}`, loginEnvelope.Data.ChallengeToken, verificationCode)))
	verifyRequest.Header.Set("Content-Type", "application/json")
	verifyRequest.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(verify, verifyRequest)
	if verify.Code != http.StatusOK || len(verify.Result().Cookies()) != 1 || !strings.Contains(verify.Body.String(), `"two_factor_enabled":true`) {
		t.Fatalf("verify = %d %s cookies=%v", verify.Code, verify.Body.String(), verify.Result().Cookies())
	}
	var auditCount int64
	if err := db.Model(&database.AuditLog{}).Where("user_id = ? AND action IN ?", user.ID, []string{"account.two_factor.setup", "account.two_factor.enable", "login"}).Count(&auditCount).Error; err != nil || auditCount < 3 {
		t.Fatalf("2FA audit count = %d, %v", auditCount, err)
	}
}

func testTOTPCode(t *testing.T, encodedSecret string, at time.Time) string {
	t.Helper()
	secretBytes, err := base32.StdEncoding.WithPadding(base32.NoPadding).DecodeString(encodedSecret)
	if err != nil {
		t.Fatal(err)
	}
	message := make([]byte, 8)
	binary.BigEndian.PutUint64(message, uint64(at.Unix()/30))
	mac := hmac.New(sha1.New, secretBytes)
	_, _ = mac.Write(message)
	digest := mac.Sum(nil)
	offset := digest[len(digest)-1] & 0x0f
	value := (uint32(digest[offset])&0x7f)<<24 | uint32(digest[offset+1])<<16 | uint32(digest[offset+2])<<8 | uint32(digest[offset+3])
	return fmt.Sprintf("%06d", value%1_000_000)
}

func TestAccountProfilePasswordAndAvatarHTTP(t *testing.T) {
	db, err := testutil.Open(t)
	if err != nil {
		t.Fatal(err)
	}
	authService := auth.NewService(db, time.Hour)
	user, err := authService.Initialize(context.Background(), "admin", "admin@example.test", "Operator", "long-password")
	if err != nil {
		t.Fatal(err)
	}
	currentToken, _, err := authService.Login(context.Background(), "admin", "long-password", "127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	otherToken, _, err := authService.Login(context.Background(), "admin@example.test", "long-password", "127.0.0.2")
	if err != nil {
		t.Fatal(err)
	}
	router := NewRouter(Dependencies{Engine: &fakeEngine{}, Auth: authService, Audit: audit.NewService(db), Tasks: task.NewService(db)})
	request := func(method, path, body, contentType, token string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		if contentType != "" {
			req.Header.Set("Content-Type", contentType)
		}
		if token != "" {
			req.AddCookie(&http.Cookie{Name: sessionCookie, Value: token})
			req.Header.Set("Origin", "http://"+req.Host)
		}
		response := httptest.NewRecorder()
		router.ServeHTTP(response, req)
		return response
	}
	unauthorized := request(http.MethodPut, "/api/v1/account/profile", `{}`, "application/json", "")
	if unauthorized.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized profile = %d", unauthorized.Code)
	}
	wrong := request(http.MethodPut, "/api/v1/account/profile", `{"username":"operator","nickname":"Operator","email":"ops@example.test","current_password":"wrong-password"}`, "application/json", currentToken)
	if wrong.Code != http.StatusForbidden {
		t.Fatalf("wrong current password = %d %s", wrong.Code, wrong.Body.String())
	}
	updated := request(http.MethodPut, "/api/v1/account/profile", `{"username":"operator","nickname":"New name","email":"OPS@example.test","current_password":"long-password"}`, "application/json", currentToken)
	if updated.Code != http.StatusOK || !strings.Contains(updated.Body.String(), `"email":"ops@example.test"`) || strings.Contains(updated.Body.String(), "long-password") {
		t.Fatalf("profile update = %d %s", updated.Code, updated.Body.String())
	}
	changed := request(http.MethodPut, "/api/v1/account/password", `{"current_password":"long-password","new_password":"new-password","confirm_password":"new-password"}`, "application/json", currentToken)
	if changed.Code != http.StatusOK {
		t.Fatalf("password change = %d %s", changed.Code, changed.Body.String())
	}
	if _, err := authService.Authenticate(context.Background(), currentToken); err != nil {
		t.Fatalf("current token revoked: %v", err)
	}
	if _, err := authService.Authenticate(context.Background(), otherToken); !errors.Is(err, auth.ErrUnauthorized) {
		t.Fatalf("other token survived: %v", err)
	}
	if _, _, err := authService.Login(context.Background(), "ops@example.test", "new-password", "127.0.0.3"); err != nil {
		t.Fatalf("updated login: %v", err)
	}

	var multipartBody bytes.Buffer
	writer := multipart.NewWriter(&multipartBody)
	part, err := writer.CreateFormFile("avatar", "avatar.webp")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = part.Write([]byte("<svg></svg>"))
	_ = writer.Close()
	req := httptest.NewRequest(http.MethodPut, "/api/v1/account/avatar", &multipartBody)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	req.AddCookie(&http.Cookie{Name: sessionCookie, Value: currentToken})
	req.Header.Set("Origin", "http://"+req.Host)
	avatarResponse := httptest.NewRecorder()
	router.ServeHTTP(avatarResponse, req)
	if avatarResponse.Code != http.StatusBadRequest || strings.Contains(avatarResponse.Body.String(), "<svg") {
		t.Fatalf("invalid avatar = %d %s", avatarResponse.Code, avatarResponse.Body.String())
	}
	missing := request(http.MethodGet, "/api/v1/account/avatar", "", "", currentToken)
	if missing.Code != http.StatusNotFound {
		t.Fatalf("missing avatar = %d %s", missing.Code, missing.Body.String())
	}
	now := time.Now().UTC()
	if err := db.Model(&database.User{}).Where("id = ?", user.ID).Updates(map[string]any{"avatar_data": []byte("stored-avatar"), "avatar_mime": "image/webp", "avatar_updated_at": now}).Error; err != nil {
		t.Fatal(err)
	}
	avatarGet := request(http.MethodGet, "/api/v1/account/avatar", "", "", currentToken)
	if avatarGet.Code != http.StatusOK || avatarGet.Header().Get("ETag") == "" || avatarGet.Header().Get("X-Content-Type-Options") != "nosniff" || avatarGet.Header().Get("Content-Type") != "image/webp" {
		t.Fatalf("avatar get = %d headers=%v", avatarGet.Code, avatarGet.Header())
	}
	etagRequest := httptest.NewRequest(http.MethodGet, "/api/v1/account/avatar", nil)
	etagRequest.Header.Set("If-None-Match", avatarGet.Header().Get("ETag"))
	etagRequest.AddCookie(&http.Cookie{Name: sessionCookie, Value: currentToken})
	etagResponse := httptest.NewRecorder()
	router.ServeHTTP(etagResponse, etagRequest)
	if etagResponse.Code != http.StatusNotModified {
		t.Fatalf("avatar ETag = %d", etagResponse.Code)
	}
	var auditCount int64
	if err := db.Model(&database.AuditLog{}).Where("user_id = ? AND action LIKE ?", user.ID, "account.%").Count(&auditCount).Error; err != nil || auditCount < 4 {
		t.Fatalf("account audit count = %d, %v", auditCount, err)
	}
}

var projectDockerVersion = regexp.MustCompile(`^/v[0-9]+\.[0-9]+`)

type projectHTTPHarness struct {
	router      *gin.Engine
	cookie      *http.Cookie
	db          *gorm.DB
	compose     *composeService.Service
	containerID string
}

type projectEmptyContainers struct{ containerdomain.Service }

func (projectEmptyContainers) List(context.Context) ([]containerdomain.Summary, error) {
	return nil, nil
}

func newProjectHTTPHarness(t *testing.T) projectHTTPHarness {
	return newProjectHTTPHarnessWithCommand(t, "/bin/true")
}

func newProjectHTTPHarnessWithCommand(t *testing.T, command string) projectHTTPHarness {
	t.Helper()
	gin.SetMode(gin.TestMode)
	containerID := strings.Repeat("ab", 32)
	imageID := "sha256:" + strings.Repeat("cd", 32)
	labels := map[string]string{
		composeService.ProjectLabel:         "shop",
		composeService.ServiceLabel:         "web",
		composeService.ContainerNumberLabel: "1",
		composeService.ConfigHashLabel:      "runtime-hash",
	}
	engine := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
		path := projectDockerVersion.ReplaceAllString(request.URL.Path, "")
		switch path {
		case "/_ping":
			w.Header().Set("Api-Version", "1.44")
			w.WriteHeader(http.StatusOK)
			_, _ = fmt.Fprint(w, "OK")
		case "/info":
			writeProjectDockerJSON(w, map[string]any{"ID": "engine-project-tests", "Name": "project-tests", "ServerVersion": "29.0", "OSType": "linux", "Architecture": "amd64"})
		case "/containers/json":
			writeProjectDockerJSON(w, []dockercontainer.Summary{{ID: containerID, Names: []string{"/shop-web-1"}, Image: "example/web:v1", ImageID: imageID, Created: 1, State: "running", Status: "Up", Labels: labels}})
		case "/containers/" + containerID + "/json":
			writeProjectDockerJSON(w, map[string]any{
				"Id": containerID, "Name": "/shop-web-1", "Image": imageID, "Created": "2026-08-28T00:00:00Z",
				"Config":          map[string]any{"Image": "example/web:v1", "Env": []string{"BASE=image", "DATABASE_PASSWORD=http-secret"}, "Labels": labels},
				"HostConfig":      map[string]any{"RestartPolicy": map[string]any{"Name": "unless-stopped"}},
				"State":           map[string]any{"Status": "running", "Running": true},
				"NetworkSettings": map[string]any{"Networks": map[string]any{}},
				"Mounts":          []any{},
			})
		case "/images/" + imageID + "/json":
			writeProjectDockerJSON(w, map[string]any{"Id": imageID, "Config": map[string]any{"Env": []string{"BASE=image"}}})
		case "/networks":
			writeProjectDockerJSON(w, []dockernetwork.Summary{})
		case "/containers/" + containerID + "/start", "/containers/" + containerID + "/stop":
			w.WriteHeader(http.StatusNotModified)
		case "/containers/" + containerID + "/restart":
			w.WriteHeader(http.StatusNoContent)
		case "/containers/" + containerID:
			if request.Method != http.MethodDelete {
				http.Error(w, "unexpected method", http.StatusMethodNotAllowed)
				return
			}
			if request.URL.Query().Get("force") != "1" {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusConflict)
				_ = json.NewEncoder(w).Encode(map[string]string{"message": "container is running"})
				return
			}
			w.WriteHeader(http.StatusNoContent)
		default:
			http.Error(w, "unexpected Docker API path "+path, http.StatusNotFound)
		}
	}))
	t.Cleanup(engine.Close)

	root := t.TempDir()
	db, err := testutil.Open(t)
	if err != nil {
		t.Fatal(err)
	}
	store, err := secret.Open(filepath.Join(root, "secret.key"))
	if err != nil {
		t.Fatal(err)
	}
	nodes, err := nodeService.NewService(db, store, engine.URL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = nodes.Close() })
	runner, err := composeService.NewRunner(command)
	if err != nil {
		t.Fatal(err)
	}
	tasks := task.NewService(db)
	projects, err := composeService.NewService(db, filepath.Join(root, "projects"), runner, tasks, projectEmptyContainers{})
	if err != nil {
		t.Fatal(err)
	}
	registries := credentialService.NewRegistryService(db, store)
	projects.SetRegistryCredentials(registries)
	authService := auth.NewService(db, time.Hour)
	if _, err := authService.Initialize(context.Background(), "admin", "admin@example.test", "", "long-password"); err != nil {
		t.Fatal(err)
	}
	token, _, err := authService.Login(context.Background(), "admin", "long-password", "127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	router := NewRouter(Dependencies{Engine: &fakeEngine{}, Auth: authService, Audit: audit.NewService(db), Tasks: tasks, Compose: projects, ComposeRunner: runner, Nodes: nodes, RegistryCredentials: registries})
	return projectHTTPHarness{router: router, cookie: &http.Cookie{Name: sessionCookie, Value: token}, db: db, compose: projects, containerID: containerID}
}

func writeProjectDockerJSON(w http.ResponseWriter, value any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(value)
}

func (h projectHTTPHarness) request(method, path string, body []byte) *httptest.ResponseRecorder {
	return h.requestWithHeaders(method, path, body, nil)
}

func (h projectHTTPHarness) requestWithHeaders(method, path string, body []byte, headers map[string]string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(method, path, bytes.NewReader(body))
	request.Header.Set("Content-Type", "application/json")
	for name, value := range headers {
		request.Header.Set(name, value)
	}
	if h.cookie != nil {
		request.AddCookie(h.cookie)
	}
	request.Header.Set("Origin", "http://"+request.Host)
	response := httptest.NewRecorder()
	h.router.ServeHTTP(response, request)
	return response
}

func TestProjectSaveRequiresDockerSocketConfirmation(t *testing.T) {
	harness := newProjectHTTPHarness(t)
	if _, err := harness.compose.Create(context.Background(), "socket-app", "services:\n  app:\n    image: alpine\n", ""); err != nil {
		t.Fatal(err)
	}
	body, err := json.Marshal(map[string]string{
		"compose": "services:\n  app:\n    image: alpine\n    volumes:\n      - /var/run/docker.sock:/var/run/docker.sock\n",
	})
	if err != nil {
		t.Fatal(err)
	}
	path := "/api/v1/nodes/local/projects/compose/socket-app"
	unconfirmed := harness.request(http.MethodPut, path, body)
	if unconfirmed.Code != http.StatusUnprocessableEntity || !strings.Contains(unconfirmed.Body.String(), "explicit confirmation") {
		t.Fatalf("unconfirmed socket save = %d %s", unconfirmed.Code, unconfirmed.Body.String())
	}
	confirmed := harness.requestWithHeaders(http.MethodPut, path, body, map[string]string{composeService.DockerSocketConfirmationHeader: "true"})
	if confirmed.Code != http.StatusOK {
		t.Fatalf("confirmed socket save = %d %s", confirmed.Code, confirmed.Body.String())
	}
}

func TestProjectSummaryHTTPDoesNotExposeManagedConfiguration(t *testing.T) {
	harness := newProjectHTTPHarness(t)
	if _, err := harness.compose.Create(context.Background(), "managed", "services:\n  web:\n    image: example/private:v1\n    environment:\n      PASSWORD: list-secret\n", "PASSWORD=list-secret\n"); err != nil {
		t.Fatal(err)
	}
	response := harness.request(http.MethodGet, "/api/v1/nodes/local/projects", nil)
	if response.Code != http.StatusOK {
		t.Fatalf("list Projects: %d %s", response.Code, response.Body.String())
	}
	text := response.Body.String()
	if !strings.Contains(text, `"declared_service_names":["web"]`) {
		t.Fatalf("missing safe service names: %s", text)
	}
	for _, forbidden := range []string{"list-secret", "example/private:v1", `"compose":`, `"environment":`, `"path":`, `"config_files":`} {
		if strings.Contains(text, forbidden) {
			t.Fatalf("Project Summary HTTP response contains %q: %s", forbidden, text)
		}
	}
}

func TestContainerBatchForceRemovesRunningContainers(t *testing.T) {
	harness := newProjectHTTPHarness(t)
	body, err := json.Marshal(map[string]any{"ids": []string{harness.containerID}, "action": "remove", "remove_volumes": false, "force": true})
	if err != nil {
		t.Fatal(err)
	}
	response := harness.request(http.MethodPost, "/api/v1/nodes/local/containers/batch", body)
	if response.Code != http.StatusOK {
		t.Fatalf("batch remove: %d %s", response.Code, response.Body.String())
	}
	var result struct {
		Data struct {
			Results []struct {
				ID      string `json:"id"`
				Success bool   `json:"success"`
				Error   string `json:"error"`
			} `json:"results"`
		} `json:"data"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if len(result.Data.Results) != 1 || result.Data.Results[0].ID != harness.containerID || !result.Data.Results[0].Success || result.Data.Results[0].Error != "" {
		t.Fatalf("batch results = %#v", result.Data.Results)
	}
	var audits int64
	if err := harness.db.Model(&database.AuditLog{}).Where("action = ? AND resource_name = ?", "container.force_remove", harness.containerID).Count(&audits).Error; err != nil || audits != 1 {
		t.Fatalf("force-remove audits = %d, %v", audits, err)
	}
}

func TestContainerBatchLifecycleActions(t *testing.T) {
	harness := newProjectHTTPHarness(t)
	for _, action := range []string{"start", "stop", "restart"} {
		t.Run(action, func(t *testing.T) {
			body, err := json.Marshal(map[string]any{"ids": []string{harness.containerID}, "action": action})
			if err != nil {
				t.Fatal(err)
			}
			response := harness.request(http.MethodPost, "/api/v1/nodes/local/containers/batch", body)
			if response.Code != http.StatusOK {
				t.Fatalf("batch %s: %d %s", action, response.Code, response.Body.String())
			}
			var result struct {
				Data struct {
					Results []struct {
						Success bool   `json:"success"`
						Error   string `json:"error"`
					} `json:"results"`
				} `json:"data"`
			}
			if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
			if len(result.Data.Results) != 1 || !result.Data.Results[0].Success || result.Data.Results[0].Error != "" {
				t.Fatalf("batch %s results = %#v", action, result.Data.Results)
			}
		})
	}
}

func TestConcurrentProjectTakeoverHTTPAllowsOneWinnerWithoutAuditSecrets(t *testing.T) {
	harness := newProjectHTTPHarness(t)
	preview := harness.request(http.MethodPost, "/api/v1/nodes/local/projects/compose/shop/takeover/preview", nil)
	if preview.Code != http.StatusOK {
		t.Fatalf("preview: %d %s", preview.Code, preview.Body.String())
	}
	var value struct {
		Data composeService.ProjectTakeoverDraft `json:"data"`
	}
	if err := json.Unmarshal(preview.Body.Bytes(), &value); err != nil {
		t.Fatal(err)
	}
	if value.Data.Fingerprint == "" || !strings.Contains(value.Data.Environment, "http-secret") {
		t.Fatalf("preview data = %#v", value.Data)
	}
	payload, err := json.Marshal(composeService.TakeoverInput{Fingerprint: value.Data.Fingerprint, ConfirmationName: "shop", Compose: value.Data.Compose, Environment: value.Data.Environment})
	if err != nil {
		t.Fatal(err)
	}

	start := make(chan struct{})
	responses := make(chan *httptest.ResponseRecorder, 2)
	var wait sync.WaitGroup
	for range 2 {
		wait.Add(1)
		go func() {
			defer wait.Done()
			<-start
			responses <- harness.request(http.MethodPost, "/api/v1/nodes/local/projects/compose/shop/takeover", payload)
		}()
	}
	close(start)
	wait.Wait()
	close(responses)
	statuses := map[int]int{}
	for response := range responses {
		statuses[response.Code]++
	}
	if statuses[http.StatusCreated] != 1 || statuses[http.StatusConflict] != 1 {
		t.Fatalf("concurrent takeover statuses = %#v", statuses)
	}

	var audits []database.AuditLog
	if err := harness.db.Where("action = ?", "project.takeover").Find(&audits).Error; err != nil {
		t.Fatal(err)
	}
	content, err := json.Marshal(audits)
	if err != nil {
		t.Fatal(err)
	}
	if len(audits) != 1 || strings.Contains(string(content), "http-secret") {
		t.Fatalf("takeover audits = %s", content)
	}
}

func TestManualProjectTakeoverHTTPSavesUserComposeAndAuditsMode(t *testing.T) {
	harness := newProjectHTTPHarness(t)
	preview := harness.request(http.MethodPost, "/api/v1/nodes/local/projects/compose/shop/takeover/preview", nil)
	if preview.Code != http.StatusOK {
		t.Fatalf("preview: %d %s", preview.Code, preview.Body.String())
	}
	var value struct {
		Data composeService.ProjectTakeoverDraft `json:"data"`
	}
	if err := json.Unmarshal(preview.Body.Bytes(), &value); err != nil {
		t.Fatal(err)
	}
	content := "name: shop\nservices:\n  web:\n    image: example/web:v2\n    restart: unless-stopped\n"
	mismatched, err := json.Marshal(map[string]string{"compose": "name: other\nservices:\n  web:\n    image: example/web:v2\n"})
	if err != nil {
		t.Fatal(err)
	}
	rejected := harness.request(http.MethodPost, "/api/v1/nodes/local/projects/compose/shop/takeover/validate", mismatched)
	if rejected.Code != http.StatusUnprocessableEntity || !strings.Contains(rejected.Body.String(), "must match the Compose Project name") {
		t.Fatalf("mismatched Project name validation = %d %s", rejected.Code, rejected.Body.String())
	}
	valid, err := json.Marshal(map[string]string{"compose": content, "environment": "APP_MODE=manual\n"})
	if err != nil {
		t.Fatal(err)
	}
	if response := harness.request(http.MethodPost, "/api/v1/nodes/local/projects/compose/shop/takeover/validate", valid); response.Code != http.StatusOK {
		t.Fatalf("validate manual draft: %d %s", response.Code, response.Body.String())
	}
	unknown, err := json.Marshal(composeService.TakeoverInput{Mode: "wizard", Fingerprint: value.Data.Fingerprint, ConfirmationName: "shop", Compose: content})
	if err != nil {
		t.Fatal(err)
	}
	if response := harness.request(http.MethodPost, "/api/v1/nodes/local/projects/compose/shop/takeover", unknown); response.Code != http.StatusConflict {
		t.Fatalf("unknown takeover mode = %d %s", response.Code, response.Body.String())
	}
	payload, err := json.Marshal(composeService.TakeoverInput{Mode: composeService.TakeoverModeManual, Fingerprint: value.Data.Fingerprint, ConfirmationName: "shop", Compose: content, Environment: "APP_MODE=manual\n"})
	if err != nil {
		t.Fatal(err)
	}
	response := harness.request(http.MethodPost, "/api/v1/nodes/local/projects/compose/shop/takeover", payload)
	if response.Code != http.StatusCreated {
		t.Fatalf("manual takeover: %d %s", response.Code, response.Body.String())
	}
	var created struct {
		Data composeService.Project `json:"data"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &created); err != nil {
		t.Fatal(err)
	}
	if !created.Data.Managed || created.Data.Metadata == nil || created.Data.Metadata.Origin != "takeover" || created.Data.Metadata.TakeoverSource != composeService.TakeoverModeManual || created.Data.Compose != content || created.Data.Environment != "APP_MODE=manual\n" {
		t.Fatalf("manual takeover Project = %#v", created.Data)
	}
	var audits []database.AuditLog
	if err := harness.db.Where("action = ?", "project.takeover_manual").Find(&audits).Error; err != nil {
		t.Fatal(err)
	}
	if len(audits) != 1 {
		t.Fatalf("manual takeover audits = %#v", audits)
	}
}

func TestExternalProjectCleanupHTTPRequiresExactNameAndAuditsTask(t *testing.T) {
	harness := newProjectHTTPHarness(t)
	wrong := harness.request(http.MethodPost, "/api/v1/nodes/local/projects/compose/shop/cleanup", []byte(`{"confirmation_name":"wrong","remove_volumes":false}`))
	if wrong.Code != http.StatusConflict {
		t.Fatalf("wrong cleanup confirmation: %d %s", wrong.Code, wrong.Body.String())
	}

	accepted := harness.request(http.MethodPost, "/api/v1/nodes/local/projects/compose/shop/cleanup", []byte(`{"confirmation_name":"shop","remove_volumes":false}`))
	if accepted.Code != http.StatusAccepted {
		t.Fatalf("cleanup: %d %s", accepted.Code, accepted.Body.String())
	}
	var payload struct {
		Data database.Task `json:"data"`
	}
	if err := json.Unmarshal(accepted.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	waitForProjectTask(t, harness.db, payload.Data.ID)

	var audits []database.AuditLog
	if err := harness.db.Where("action = ?", "project.cleanup").Find(&audits).Error; err != nil {
		t.Fatal(err)
	}
	if len(audits) != 1 || audits[0].ResourceName != "shop" {
		t.Fatalf("cleanup audits = %#v", audits)
	}
}

func waitForProjectTask(t *testing.T, db *gorm.DB, id string) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		var row database.Task
		if err := db.First(&row, "id = ?", id).Error; err != nil {
			t.Fatal(err)
		}
		if row.Status == task.StatusSuccess {
			return
		}
		if row.Status == task.StatusFailed || row.Status == task.StatusCanceled {
			t.Fatalf("cleanup task ended with %s: %s", row.Status, row.Message)
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("cleanup task %s did not finish", id)
}
