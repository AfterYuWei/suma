package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/suma/suma/server/internal/testutil"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
	"github.com/suma/suma/server/internal/agenthub"
	"github.com/suma/suma/server/internal/agentwire"
	"github.com/suma/suma/server/internal/audit"
	"github.com/suma/suma/server/internal/auth"
	containerdomain "github.com/suma/suma/server/internal/container"
	containermonitor "github.com/suma/suma/server/internal/containermonitor"
	"github.com/suma/suma/server/internal/database"
	"github.com/suma/suma/server/internal/node"
	"github.com/suma/suma/server/internal/secret"
	"gorm.io/gorm"
)

func TestAgentRevocationDuringControlHandshake(t *testing.T) {
	gin.SetMode(gin.TestMode)
	root := t.TempDir()
	db, err := testutil.Open(t)
	if err != nil {
		t.Fatal(err)
	}
	store, err := secret.Open(filepath.Join(root, "secret.key"))
	if err != nil {
		t.Fatal(err)
	}
	nodes, err := node.NewService(db, store, "unix:///var/run/docker.sock")
	if err != nil {
		t.Fatal(err)
	}
	defer nodes.Close()
	hub, err := agenthub.New()
	if err != nil {
		t.Fatal(err)
	}
	defer hub.Close()
	nodes.SetAgentHub(hub)
	issued, err := nodes.IssueAgentEnrollment(context.Background(), node.AgentEnrollmentInput{Name: "Handshake"})
	if err != nil {
		t.Fatal(err)
	}
	_, credential, err := nodes.ClaimAgentEnrollment(context.Background(), issued.Token, agentwire.ProtocolVersion)
	if err != nil {
		t.Fatal(err)
	}
	checked, resume := make(chan struct{}), make(chan struct{})
	var once sync.Once
	if err := db.Callback().Query().After("gorm:query").Register("test:pause_agent_auth", func(tx *gorm.DB) {
		if tx.Statement.Table == "agent_credentials" {
			once.Do(func() { close(checked); <-resume })
		}
	}); err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(NewRouter(Dependencies{Nodes: nodes, Agents: hub, Auth: auth.NewService(db, time.Hour)}))
	defer server.Close()
	defer func() {
		select {
		case <-resume:
		default:
			close(resume)
		}
	}()
	connected := make(chan *websocket.Conn, 1)
	dialError := make(chan error, 1)
	go func() {
		ws, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http")+"/ws/agents/control", http.Header{
			"Authorization": {"Bearer " + credential}, "X-SUMA-Agent-Node-ID": {issued.NodeID}, "X-SUMA-Agent-Protocol": {"1"},
		})
		if err != nil {
			dialError <- err
			return
		}
		connected <- ws
	}()
	select {
	case <-checked:
	case <-time.After(5 * time.Second):
		t.Fatal("Agent did not authenticate")
	}
	if err := nodes.RevokeAgent(context.Background(), issued.NodeID); err != nil {
		t.Fatal(err)
	}
	close(resume)
	select {
	case ws := <-connected:
		defer ws.Close()
		_ = ws.SetReadDeadline(time.Now().Add(5 * time.Second))
		_, _, err := ws.ReadMessage()
		var timeout net.Error
		if err == nil || (errors.As(err, &timeout) && timeout.Timeout()) {
			t.Fatalf("revoked Agent reached Engine activation or kept its connection: %v", err)
		}
	case err := <-dialError:
		t.Fatalf("initial handshake failed before the revocation recheck: %v", err)
	case <-time.After(5 * time.Second):
		t.Fatal("control handshake did not finish")
	}
	if hub.Connected(issued.NodeID) {
		t.Fatal("revoked Agent attached a control session after the disconnect")
	}
}

func TestAgentEnrollmentAndDockerRuntimeOverWSS(t *testing.T) {
	testAgentReconnect(t, false)
}

func TestConfirmDetectedEngineOverWSS(t *testing.T) {
	testAgentReconnect(t, true)
}

func testAgentReconnect(t *testing.T, confirmDetected bool) {
	gin.SetMode(gin.TestMode)
	root := t.TempDir()
	observationID := strings.Repeat("c", 64)
	var engineID atomic.Value
	engineID.Store("agent-engine")
	eventCanceled := make(chan struct{}, 1)
	dockerSocket := filepath.Join(root, "docker.sock")
	listener, err := net.Listen("unix", dockerSocket)
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	versioned := regexp.MustCompile(`^/v[0-9]+\.[0-9]+`)
	engine := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch versioned.ReplaceAllString(r.URL.Path, "") {
		case "/_ping":
			w.Header().Set("Api-Version", "1.44")
			_, _ = fmt.Fprint(w, "OK")
		case "/info":
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{"ID": engineID.Load(), "Name": "agent-test", "ServerVersion": "29.0", "OSType": "linux"})
		case "/containers/json":
			writeProjectDockerJSON(w, []map[string]any{{"Id": observationID, "NetworkSettings": map[string]any{"Networks": map[string]any{"app_default": map[string]any{"IPAddress": "172.20.0.2"}}}}})
		case "/containers/" + observationID + "/json":
			writeProjectDockerJSON(w, map[string]any{"Id": observationID, "RestartCount": 2, "Config": map[string]any{"Healthcheck": map[string]any{"Test": []string{"CMD", "check"}}}, "HostConfig": map[string]any{"Memory": 512}, "State": map[string]any{"Status": "running", "Running": true, "StartedAt": "2026-10-12T00:00:00Z", "OOMKilled": false, "Health": map[string]any{"Status": "healthy"}}})
		case "/containers/" + observationID + "/stats":
			writeProjectDockerJSON(w, map[string]any{"read": time.Now().UTC(), "memory_stats": map[string]any{"usage": 100, "stats": map[string]int{"inactive_file": 40}}})
		case "/events":
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{"Type": "container", "Action": "start", "timeNano": time.Now().UnixNano(), "Actor": map[string]any{"ID": observationID}})
			if r.URL.Query().Get("until") == "" {
				w.(http.Flusher).Flush()
				<-r.Context().Done()
				eventCanceled <- struct{}{}
			}
		default:
			http.NotFound(w, r)
		}
	})}
	go func() { _ = engine.Serve(listener) }()
	defer engine.Close()
	db, err := testutil.Open(t)
	if err != nil {
		t.Fatal(err)
	}
	store, err := secret.Open(filepath.Join(root, "secret.key"))
	if err != nil {
		t.Fatal(err)
	}
	nodes, err := node.NewService(db, store, "unix:///var/run/docker.sock")
	if err != nil {
		t.Fatal(err)
	}
	defer nodes.Close()
	hub, err := agenthub.New()
	if err != nil {
		t.Fatal(err)
	}
	defer hub.Close()
	nodes.SetAgentHub(hub)
	adminAuth := auth.NewService(db, time.Hour)
	router := NewRouter(Dependencies{Nodes: nodes, Agents: hub, Auth: adminAuth, Audit: audit.NewService(db), AgentPublicURL: "https://suma.example"})
	server := httptest.NewServer(router)
	defer server.Close()
	unauthorized := httptest.NewRecorder()
	unauthorizedRequest := httptest.NewRequest(http.MethodPost, "/api/v1/agent-enrollments", strings.NewReader(`{"name":"edge"}`))
	unauthorizedRequest.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(unauthorized, unauthorizedRequest)
	if unauthorized.Code != http.StatusUnauthorized {
		t.Fatalf("enrollment creation bypassed session: %d", unauthorized.Code)
	}
	unauthorizedReplacement := httptest.NewRecorder()
	unauthorizedReplacementRequest := httptest.NewRequest(http.MethodPost, "/api/v1/nodes/local/agent/replace-engine", strings.NewReader(`{}`))
	unauthorizedReplacementRequest.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(unauthorizedReplacement, unauthorizedReplacementRequest)
	if unauthorizedReplacement.Code != http.StatusUnauthorized {
		t.Fatalf("Engine replacement bypassed session: %d", unauthorizedReplacement.Code)
	}
	if _, err := adminAuth.Initialize(context.Background(), "admin", "admin@example.test", "", "AgentAdmin123!"); err != nil {
		t.Fatal(err)
	}
	adminToken, _, err := adminAuth.Login(context.Background(), "admin", "AgentAdmin123!", "127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	adminRequest := func(method, path, body string) *httptest.ResponseRecorder {
		t.Helper()
		request := httptest.NewRequest(method, path, strings.NewReader(body))
		request.AddCookie(&http.Cookie{Name: sessionCookie, Value: adminToken})
		request.Header.Set("Origin", "http://"+request.Host)
		request.Header.Set("Content-Type", "application/json")
		response := httptest.NewRecorder()
		router.ServeHTTP(response, request)
		return response
	}
	created := adminRequest(http.MethodPost, "/api/v1/agent-enrollments", `{"name":"API-paired node"}`)
	if created.Code != http.StatusCreated {
		t.Fatalf("admin pairing: %d %s", created.Code, created.Body.String())
	}
	var adminEnrollment struct {
		Data struct {
			NodeID string `json:"node_id"`
			Token  string `json:"token"`
		} `json:"data"`
	}
	if err := json.Unmarshal(created.Body.Bytes(), &adminEnrollment); err != nil || adminEnrollment.Data.NodeID == "" || len(adminEnrollment.Data.Token) != 64 {
		t.Fatalf("invalid pairing response: %s, %v", created.Body.String(), err)
	}
	status := adminRequest(http.MethodGet, "/api/v1/agent-enrollments/"+adminEnrollment.Data.NodeID, "")
	if status.Code != http.StatusOK || strings.Contains(status.Body.String(), adminEnrollment.Data.Token) {
		t.Fatalf("pairing status exposed one-time token: %d %s", status.Code, status.Body.String())
	}
	reissued := adminRequest(http.MethodPost, "/api/v1/agent-enrollments/"+adminEnrollment.Data.NodeID+"/reissue", "")
	if reissued.Code != http.StatusOK || !strings.Contains(reissued.Body.String(), `"token":`) || strings.Contains(reissued.Body.String(), adminEnrollment.Data.Token) {
		t.Fatalf("admin pairing reissue: %d %s", reissued.Code, reissued.Body.String())
	}
	canceled := adminRequest(http.MethodDelete, "/api/v1/agent-enrollments/"+adminEnrollment.Data.NodeID, "")
	if canceled.Code != http.StatusOK {
		t.Fatalf("admin pairing cancel: %d %s", canceled.Code, canceled.Body.String())
	}
	if _, err := nodes.Get(context.Background(), adminEnrollment.Data.NodeID); err == nil {
		t.Fatal("canceled pending API node still exists")
	}
	automaticRouter := NewRouter(Dependencies{Nodes: nodes, Agents: hub, Auth: adminAuth, Audit: audit.NewService(db)})
	automaticRequest := func(origin string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(http.MethodPost, "/api/v1/agent-enrollments", strings.NewReader(`{"name":"automatic-pairing"}`))
		request.AddCookie(&http.Cookie{Name: sessionCookie, Value: adminToken})
		request.Header.Set("Origin", origin)
		request.Header.Set("Content-Type", "application/json")
		request.Header.Set("X-Forwarded-Proto", "https")
		response := httptest.NewRecorder()
		automaticRouter.ServeHTTP(response, request)
		return response
	}
	for _, origin := range []string{"", "http://example.com", "https://other.example.com"} {
		response := automaticRequest(origin)
		if response.Code == http.StatusCreated {
			t.Fatalf("Agent pairing unexpectedly accepted origin %q: %s", origin, response.Body.String())
		}
	}
	automatic := automaticRequest("https://example.com")
	if automatic.Code != http.StatusCreated || !strings.Contains(automatic.Body.String(), `"public_url":"https://example.com"`) {
		t.Fatalf("HTTPS page origin did not configure Agent pairing: %d %s", automatic.Code, automatic.Body.String())
	}
	var automaticEnrollment struct {
		Data struct {
			NodeID string `json:"node_id"`
		} `json:"data"`
	}
	if err := json.Unmarshal(automatic.Body.Bytes(), &automaticEnrollment); err != nil || automaticEnrollment.Data.NodeID == "" {
		t.Fatalf("invalid automatic pairing response: %s, %v", automatic.Body.String(), err)
	}
	reissueRequest := httptest.NewRequest(http.MethodPost, "/api/v1/agent-enrollments/"+automaticEnrollment.Data.NodeID+"/reissue", nil)
	reissueRequest.AddCookie(&http.Cookie{Name: sessionCookie, Value: adminToken})
	reissueRequest.Header.Set("Origin", "https://example.com")
	reissueResponse := httptest.NewRecorder()
	automaticRouter.ServeHTTP(reissueResponse, reissueRequest)
	if reissueResponse.Code != http.StatusOK || !strings.Contains(reissueResponse.Body.String(), `"public_url":"https://example.com"`) {
		t.Fatalf("HTTPS page origin did not configure Agent reissue: %d %s", reissueResponse.Code, reissueResponse.Body.String())
	}
	issued, err := nodes.IssueAgentEnrollment(context.Background(), node.AgentEnrollmentInput{Name: "edge"})
	if err != nil {
		t.Fatal(err)
	}
	request, _ := http.NewRequest(http.MethodPost, server.URL+"/api/v1/agents/enroll", strings.NewReader(`{"protocol":1,"version":"test"}`))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Authorization", "Bearer "+issued.Token)
	response, err := server.Client().Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != 200 {
		t.Fatalf("enrollment failed: %d", response.StatusCode)
	}
	var result struct {
		Data struct {
			NodeID     string `json:"node_id"`
			Credential string `json:"credential"`
		} `json:"data"`
	}
	if err := json.NewDecoder(response.Body).Decode(&result); err != nil {
		t.Fatal(err)
	}
	if result.Data.NodeID != issued.NodeID || result.Data.Credential == "" {
		t.Fatal("invalid credential exchange")
	}
	retry, _ := http.NewRequest(http.MethodPost, server.URL+"/api/v1/agents/enroll", strings.NewReader(`{"protocol":1,"version":"test"}`))
	retry.Header.Set("Content-Type", "application/json")
	retry.Header.Set("Authorization", "Bearer "+issued.Token)
	retryResponse, err := server.Client().Do(retry)
	if err != nil {
		t.Fatal(err)
	}
	defer retryResponse.Body.Close()
	if retryResponse.StatusCode != http.StatusUnauthorized {
		t.Fatalf("used token was accepted again: status=%d", retryResponse.StatusCode)
	}
	address := "ws" + strings.TrimPrefix(server.URL, "http")
	headers := http.Header{"Authorization": {"Bearer " + result.Data.Credential}, "X-SUMA-Agent-Node-ID": {issued.NodeID}, "X-SUMA-Agent-Protocol": {"1"}, "X-SUMA-Agent-Version": {"test"}}
	if _, response, err := websocket.DefaultDialer.Dial(address+"/ws/agents/control", http.Header{"Cookie": {sessionCookie + "=" + adminToken}}); err == nil || response == nil || response.StatusCode != http.StatusUnauthorized {
		t.Fatalf("browser session reached Agent control channel: response=%v, err=%v", response, err)
	}
	browserHeaders := headers.Clone()
	browserHeaders.Set("Origin", "http://browser.example")
	if _, response, err := websocket.DefaultDialer.Dial(address+"/ws/agents/control", browserHeaders); err == nil || response == nil || response.StatusCode != http.StatusForbidden {
		t.Fatalf("browser Origin reached Agent control channel: response=%v, err=%v", response, err)
	}
	control, _, err := websocket.DefaultDialer.Dial(address+"/ws/agents/control", headers)
	if err != nil {
		t.Fatal(err)
	}
	defer control.Close()
	serveControl := func(control *websocket.Conn, headers http.Header) <-chan struct{} {
		closed := make(chan struct{})
		go func() {
			defer close(closed)
			for {
				_, payload, err := control.ReadMessage()
				if err != nil {
					return
				}
				var message struct {
					Type string `json:"type"`
					ID   string `json:"id"`
				}
				if json.Unmarshal(payload, &message) != nil || message.Type != "open" {
					return
				}
				go func() {
					backend, err := net.Dial("unix", dockerSocket)
					if err != nil {
						return
					}
					stream, _, err := websocket.DefaultDialer.Dial(address+"/ws/agents/streams/"+message.ID, headers)
					if err != nil {
						_ = backend.Close()
						return
					}
					_ = agentwire.Bridge(context.Background(), backend, stream)
				}()
			}
		}()
		return closed
	}
	controlClosed := serveControl(control, headers)
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		view, err := nodes.Get(context.Background(), issued.NodeID)
		if err == nil && view.Status == "online" {
			client, err := nodes.Runtime(context.Background(), issued.NodeID)
			// Activation publishes the online row before invalidating the old
			// runtime cache. A cold connection in that window must be retried.
			if errors.Is(err, node.ErrRuntimeChanged) {
				time.Sleep(20 * time.Millisecond)
				continue
			}
			if err != nil {
				t.Fatal(err)
			}
			info, err := client.Info(context.Background())
			if err != nil || info.ID != "agent-engine" {
				t.Fatalf("Docker runtime failed through Agent: %+v, %v", info, err)
			}
			diagnostic, err := containerdomain.ReadDiagnostics(context.Background(), client, observationID)
			if err != nil || diagnostic.Runtime.RestartCount == nil || *diagnostic.Runtime.RestartCount != 2 {
				t.Fatalf("Agent diagnostic failed: %v", err)
			}
			list, err := client.List(context.Background())
			if err != nil || len(list) != 1 || len(list[0].Networks) != 1 || list[0].Networks[0].IPAddress != "172.20.0.2" {
				t.Fatalf("Agent list networks failed: %v", err)
			}
			pointStream, err := containerdomain.OpenNormalizedStats(context.Background(), client, observationID)
			if err != nil {
				t.Fatal(err)
			}
			var point containerdomain.Metrics
			err = json.NewDecoder(pointStream).Decode(&point)
			_ = pointStream.Close()
			if err != nil || point.MemoryBytes != 60 {
				t.Fatalf("Agent normalized statistics failed: %v", err)
			}
			history, err := containerdomain.ReadContainerEvents(context.Background(), client, issued.NodeID, observationID, containerdomain.EventQuery{Since: time.Now().Add(-time.Hour), Until: time.Now(), Limit: 200})
			if err != nil || len(history.Events) != 1 || history.Events[0].NodeID != issued.NodeID {
				t.Fatalf("Agent event history failed: %v", err)
			}
			watchCtx, cancelWatch := context.WithTimeout(context.Background(), time.Second)
			_ = containerdomain.WatchContainerEvents(watchCtx, client, issued.NodeID, observationID, time.Now().Add(-time.Minute), func(containerdomain.ContainerEvent) error { cancelWatch(); return nil })
			cancelWatch()
			select {
			case <-eventCanceled:
			case <-time.After(time.Second):
				t.Fatal("Agent event stream was not canceled")
			}
			inventory, err := client.MonitoringInventory(context.Background())
			if err != nil || len(inventory) != 1 || inventory[0].ID != observationID {
				t.Fatalf("Agent monitoring inventory failed: %v", err)
			}
			monitorCtx, stopMonitor := context.WithTimeout(context.Background(), time.Second)
			observed := false
			_ = client.MonitoringEvents(monitorCtx, time.Now().Add(-time.Minute), func(e containerdomain.ContainerEvent, _ containermonitor.Inventory) error {
				observed = e.ContainerID == observationID
				stopMonitor()
				return nil
			})
			stopMonitor()
			if !observed {
				t.Fatal("Agent monitoring event missing")
			}
			select {
			case <-eventCanceled:
			case <-time.After(time.Second):
				t.Fatal("Agent monitoring event stream not canceled")
			}
			expiredAt := time.Now().Add(-time.Second)
			if err := db.Model(&database.AgentEnrollment{}).Where("node_id = ?", issued.NodeID).Update("expires_at", expiredAt).Error; err != nil {
				t.Fatal(err)
			}
			if _, _, err := nodes.ClaimAgentEnrollment(context.Background(), issued.Token, agentwire.ProtocolVersion); err == nil {
				t.Fatal("expired enrollment token was accepted")
			}
			if info, err := client.Info(context.Background()); err != nil || info.ID != "agent-engine" {
				t.Fatalf("active Agent lost Docker streams when its token expired: %+v, %v", info, err)
			}
			mismatch := database.Node{ID: "old-node", Name: "Old node", ConnectionType: node.ConnectionUnix, Endpoint: "unix:///missing/docker.sock", TLSMode: node.TLSDisabled, AllowedBindRootsJSON: "[]", EngineID: "different-engine", Enabled: true, Status: "offline"}
			if err := db.Create(&mismatch).Error; err != nil {
				t.Fatal(err)
			}
			oldEnrollment, err := nodes.IssueAgentEnrollment(context.Background(), node.AgentEnrollmentInput{NodeID: mismatch.ID, Name: mismatch.Name})
			if err != nil {
				t.Fatal(err)
			}
			_, oldSecret, err := nodes.ClaimAgentEnrollment(context.Background(), oldEnrollment.Token, agentwire.ProtocolVersion)
			if err != nil {
				t.Fatal(err)
			}
			oldHeaders := http.Header{"Authorization": {"Bearer " + oldSecret}, "X-SUMA-Agent-Node-ID": {mismatch.ID}, "X-SUMA-Agent-Protocol": {"1"}, "X-SUMA-Agent-Version": {"test"}}
			oldControl, _, err := websocket.DefaultDialer.Dial(address+"/ws/agents/control", oldHeaders)
			if err != nil {
				t.Fatal(err)
			}
			defer oldControl.Close()
			oldControlClosed := make(chan error, 1)
			go func() {
				for {
					_, payload, err := oldControl.ReadMessage()
					if err != nil {
						oldControlClosed <- err
						return
					}
					var message struct {
						Type string `json:"type"`
						ID   string `json:"id"`
					}
					if json.Unmarshal(payload, &message) != nil || message.Type != "open" {
						return
					}
					go func() {
						backend, err := net.Dial("unix", dockerSocket)
						if err != nil {
							return
						}
						stream, _, err := websocket.DefaultDialer.Dial(address+"/ws/agents/streams/"+message.ID, oldHeaders)
						if err != nil {
							_ = backend.Close()
							return
						}
						_ = agentwire.Bridge(context.Background(), backend, stream)
					}()
				}
			}()
			mismatchDeadline := time.Now().Add(5 * time.Second)
			for time.Now().Before(mismatchDeadline) {
				old, _ := nodes.Get(context.Background(), mismatch.ID)
				if old.AgentEnrollment != nil && old.AgentEnrollment.LastError != "" {
					if old.ConnectionType != node.ConnectionUnix || old.EngineID != "different-engine" {
						t.Fatalf("failed migration changed existing node: %+v", old)
					}
					break
				}
				time.Sleep(20 * time.Millisecond)
			}
			old, _ := nodes.Get(context.Background(), mismatch.ID)
			if old.AgentEnrollment == nil || old.AgentEnrollment.LastError == "" {
				t.Fatal("Engine ID mismatch was not reported")
			}
			select {
			case err := <-oldControlClosed:
				if !websocket.IsCloseError(err, websocket.CloseInternalServerErr) {
					t.Fatalf("Agent activation failed without a WebSocket close reason: %v", err)
				}
			case <-time.After(5 * time.Second):
				t.Fatal("Agent activation did not close the control connection")
			}
			duplicate, err := nodes.IssueAgentEnrollment(context.Background(), node.AgentEnrollmentInput{Name: "Duplicate Engine"})
			if err != nil {
				t.Fatal(err)
			}
			_, duplicateSecret, err := nodes.ClaimAgentEnrollment(context.Background(), duplicate.Token, agentwire.ProtocolVersion)
			if err != nil {
				t.Fatal(err)
			}
			duplicateHeaders := http.Header{"Authorization": {"Bearer " + duplicateSecret}, "X-SUMA-Agent-Node-ID": {duplicate.NodeID}, "X-SUMA-Agent-Protocol": {"1"}, "X-SUMA-Agent-Version": {"test"}}
			duplicateControl, _, err := websocket.DefaultDialer.Dial(address+"/ws/agents/control", duplicateHeaders)
			if err != nil {
				t.Fatal(err)
			}
			defer duplicateControl.Close()
			go func() {
				for {
					_, payload, err := duplicateControl.ReadMessage()
					if err != nil {
						return
					}
					var message struct {
						Type string `json:"type"`
						ID   string `json:"id"`
					}
					if json.Unmarshal(payload, &message) != nil || message.Type != "open" {
						return
					}
					go func() {
						backend, err := net.Dial("unix", dockerSocket)
						if err != nil {
							return
						}
						stream, _, err := websocket.DefaultDialer.Dial(address+"/ws/agents/streams/"+message.ID, duplicateHeaders)
						if err != nil {
							_ = backend.Close()
							return
						}
						_ = agentwire.Bridge(context.Background(), backend, stream)
					}()
				}
			}()
			duplicateDeadline := time.Now().Add(5 * time.Second)
			for time.Now().Before(duplicateDeadline) {
				view, _ := nodes.Get(context.Background(), duplicate.NodeID)
				if view.AgentEnrollment != nil && view.AgentEnrollment.LastError != "" {
					if view.Status != "pairing" || view.EngineID != "" || !strings.Contains(view.AgentEnrollment.LastError, "already registered") {
						first, _ := nodes.Get(context.Background(), issued.NodeID)
						t.Fatalf("duplicate Engine activation changed node: %+v, enrollment error: %q, first node: %+v", view, view.AgentEnrollment.LastError, first)
					}
					break
				}
				time.Sleep(20 * time.Millisecond)
			}
			duplicateView, _ := nodes.Get(context.Background(), duplicate.NodeID)
			if duplicateView.AgentEnrollment == nil || duplicateView.AgentEnrollment.LastError == "" {
				t.Fatal("duplicate Engine ID was not rejected")
			}
			_ = control.Close()
			select {
			case <-controlClosed:
			case <-time.After(5 * time.Second):
				t.Fatal("Agent did not disconnect")
			}
			reconnected, _, err := websocket.DefaultDialer.Dial(address+"/ws/agents/control", headers)
			if err != nil {
				t.Fatalf("saved credential failed to reconnect after token expiry: %v", err)
			}
			defer reconnected.Close()
			reconnectedClosed := serveControl(reconnected, headers)
			reconnectDeadline := time.Now().Add(5 * time.Second)
			for !hub.Connected(issued.NodeID) && time.Now().Before(reconnectDeadline) {
				time.Sleep(20 * time.Millisecond)
			}
			if info, err := client.Info(context.Background()); err != nil || info.ID != "agent-engine" {
				t.Fatalf("Docker runtime failed after reconnect: %+v, %v", info, err)
			}
			revoked := adminRequest(http.MethodPost, "/api/v1/nodes/"+issued.NodeID+"/agent/revoke", "")
			if revoked.Code != http.StatusOK {
				t.Fatalf("revoke Agent: %d %s", revoked.Code, revoked.Body.String())
			}
			select {
			case <-reconnectedClosed:
			case <-time.After(5 * time.Second):
				t.Fatal("revocation did not close the active Agent connection")
			}
			for _, path := range []string{"/ws/agents/control", "/ws/agents/streams/unused"} {
				if ws, response, err := websocket.DefaultDialer.Dial(address+path, headers); err == nil {
					_ = ws.Close()
					t.Fatalf("revoked credential reached %s", path)
				} else if response == nil || response.StatusCode != http.StatusUnauthorized {
					t.Fatalf("revoked credential rejection for %s: response=%v, err=%v", path, response, err)
				}
			}
			replacementPath := "/api/v1/nodes/" + issued.NodeID + "/agent/replace-engine"
			badReplacement := adminRequest(http.MethodPost, replacementPath, `{"previous_engine_id":"agent-engine","engine_id":"replacement-engine","confirmation":"wrong-name"}`)
			if badReplacement.Code != http.StatusUnprocessableEntity {
				t.Fatalf("unconfirmed Engine replacement accepted: %d %s", badReplacement.Code, badReplacement.Body.String())
			}
			replacement := adminRequest(http.MethodPost, replacementPath, `{"previous_engine_id":"agent-engine","engine_id":"replacement-engine","confirmation":"edge"}`)
			if replacement.Code != http.StatusCreated || replacement.Header().Get("Cache-Control") != "no-store" {
				t.Fatalf("Engine replacement failed: %d %s", replacement.Code, replacement.Body.String())
			}
			var replaced struct {
				Data node.AgentEnrollmentView `json:"data"`
			}
			if err := json.Unmarshal(replacement.Body.Bytes(), &replaced); err != nil || replaced.Data.NodeID != issued.NodeID || len(replaced.Data.Token) != 64 {
				t.Fatalf("replacement lost node identity: %v", err)
			}
			stale := adminRequest(http.MethodPost, replacementPath, `{"previous_engine_id":"agent-engine","engine_id":"other-engine","confirmation":"edge"}`)
			if stale.Code != http.StatusUnprocessableEntity {
				t.Fatal("stale replacement request was accepted")
			}
			var auditRow database.AuditLog
			if err := db.Where("action = ?", "agent.engine.replace").First(&auditRow).Error; err != nil || !strings.Contains(auditRow.ResourceName, "agent-engine -> replacement-engine") || strings.Contains(auditRow.ResourceName, replaced.Data.Token) {
				t.Fatalf("replacement audit missing identity evidence or exposed token: %+v %v", auditRow, err)
			}
			_, replacementCredential, err := nodes.ClaimAgentEnrollment(context.Background(), replaced.Data.Token, agentwire.ProtocolVersion)
			if err != nil {
				t.Fatal(err)
			}
			replacementHeaders := headers.Clone()
			replacementHeaders.Set("Authorization", "Bearer "+replacementCredential)
			wrongEngine, _, err := websocket.DefaultDialer.Dial(address+"/ws/agents/control", replacementHeaders)
			if err != nil {
				t.Fatal(err)
			}
			defer wrongEngine.Close()
			wrongClosed := serveControl(wrongEngine, replacementHeaders)
			select {
			case <-wrongClosed:
			case <-time.After(5 * time.Second):
				t.Fatal("replacement accepted an unconfirmed Engine")
			}
			failed, err := nodes.Get(context.Background(), issued.NodeID)
			if err != nil || failed.EngineID != "replacement-engine" || failed.Status == "online" || failed.AgentEnrollment == nil || !strings.Contains(failed.AgentEnrollment.LastError, "does not match") {
				t.Fatalf("replacement bypassed Engine verification: %+v %v", failed, err)
			}
			expectedEngine := "replacement-engine"
			if confirmDetected {
				expectedEngine = "agent-engine"
				if failed.EngineChange == nil || failed.EngineChange.EngineID != "agent-engine" {
					t.Fatal("missing detected Engine")
				}
				confirmPath := "/api/v1/nodes/" + issued.NodeID + "/agent/confirm-engine"
				body, err := json.Marshal(failed.EngineChange)
				if err != nil {
					t.Fatal(err)
				}
				if strings.Contains(string(body), replacementCredential) {
					t.Fatal("credential exposed in observation")
				}
				if invalid := adminRequest(http.MethodPost, confirmPath, strings.Replace(string(body), "agent-engine", "other-engine", 1)); invalid.Code != 409 {
					t.Fatal("unobserved engine accepted")
				}
				if confirmed := adminRequest(http.MethodPost, confirmPath, string(body)); confirmed.Code != 200 {
					t.Fatalf("confirmation failed: %d %s", confirmed.Code, confirmed.Body.String())
				}
				if repeat := adminRequest(http.MethodPost, confirmPath, string(body)); repeat.Code != 409 {
					t.Fatal("duplicate confirmation accepted")
				}

				var confirmationAudit database.AuditLog
				if err := db.Where("action = ?", "agent.engine.confirm").First(&confirmationAudit).Error; err != nil || !strings.Contains(confirmationAudit.ResourceName, "replacement-engine -> agent-engine") {
					t.Fatal("missing confirmation audit")
				}
			} else {
				engineID.Store(expectedEngine)
			}
			replacementControl, _, err := websocket.DefaultDialer.Dial(address+"/ws/agents/control", replacementHeaders)
			if err != nil {
				t.Fatal(err)
			}
			defer replacementControl.Close()
			serveControl(replacementControl, replacementHeaders)
			deadline := time.Now().Add(5 * time.Second)
			for time.Now().Before(deadline) {
				ready, err := nodes.Get(context.Background(), issued.NodeID)
				if err == nil && ready.Status == "online" && ready.EngineID == expectedEngine && ready.AgentEnrollment != nil && ready.AgentEnrollment.LastError == "" {
					runtime, err := nodes.Runtime(context.Background(), issued.NodeID)
					if err != nil {
						t.Fatal(err)
					}
					defer runtime.Close()
					if info, err := runtime.Info(context.Background()); err != nil || info.ID != expectedEngine {
						t.Fatalf("replacement runtime failed: %+v %v", info, err)
					}
					return
				}
				time.Sleep(20 * time.Millisecond)
			}
			t.Fatal("confirmed replacement Engine did not go online")
		}
		time.Sleep(20 * time.Millisecond)
	}
	view, _ := nodes.Get(context.Background(), issued.NodeID)
	t.Fatalf("Agent Docker runtime never became ready: %+v", view)
}
