package node

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"net/url"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/suma/suma/server/internal/agenthub"
	"github.com/suma/suma/server/internal/compose"
	"github.com/suma/suma/server/internal/database"
	"github.com/suma/suma/server/internal/docker"
	"github.com/suma/suma/server/internal/secret"
	"github.com/suma/suma/server/internal/task"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	ConnectionUnix  = "unix"
	ConnectionTCP   = "tcp"
	ConnectionAgent = "agent"
	TLSRequired     = "required"
	TLSDisabled     = "disabled"
)

var validID = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,62}$`)

// ErrRuntimeChanged means a connection was invalidated before it could be cached.
// Callers waiting for activation may retry after the connection settings settle.
var ErrRuntimeChanged = errors.New("Docker node connection changed; retry request")

var tailscaleIPv4 = &net.IPNet{
	IP:   net.IPv4(100, 64, 0, 0),
	Mask: net.CIDRMask(10, 32),
}

type Input struct {
	Name                  string  `json:"name"`
	ConnectionType        string  `json:"connection_type"`
	Endpoint              string  `json:"endpoint"`
	TLSMode               string  `json:"tls_mode"`
	TLSCredentialID       *uint   `json:"tls_credential_id"`
	PlaintextConfirmation string  `json:"plaintext_confirmation"`
	Enabled               bool    `json:"enabled"`
	GroupIDs              *[]uint `json:"group_ids,omitempty"`
}

type View struct {
	EngineChange     *EngineChange        `json:"engine_change,omitempty"`
	ID               string               `json:"id"`
	Name             string               `json:"name"`
	ConnectionType   string               `json:"connection_type"`
	Endpoint         string               `json:"endpoint"`
	TLSMode          string               `json:"tls_mode"`
	TLSCredentialID  *uint                `json:"tls_credential_id,omitempty"`
	Enabled          bool                 `json:"enabled"`
	EngineID         string               `json:"engine_id,omitempty"`
	EngineVersion    string               `json:"engine_version,omitempty"`
	Status           string               `json:"status"`
	LastError        string               `json:"last_error,omitempty"`
	LastLatencyMS    int64                `json:"last_latency_ms,omitempty"`
	LastCheckedAt    *time.Time           `json:"last_checked_at,omitempty"`
	AgentVersion     string               `json:"agent_version,omitempty"`
	AgentConnectedAt *time.Time           `json:"agent_connected_at,omitempty"`
	AgentEnrollment  *AgentEnrollmentView `json:"agent_enrollment,omitempty"`
	CreatedAt        time.Time            `json:"created_at"`
	UpdatedAt        time.Time            `json:"updated_at"`
	GroupIDs         []uint               `json:"group_ids"`
}

type TLSCredentialInput struct {
	Name              string   `json:"name"`
	CA                string   `json:"ca"`
	Certificate       string   `json:"certificate"`
	PrivateKey        string   `json:"private_key"`
	AuthorizedNodeIDs []string `json:"authorized_node_ids"`
}

type TLSCredentialView struct {
	ID                uint       `json:"id"`
	Name              string     `json:"name"`
	Fingerprint       string     `json:"fingerprint"`
	AuthorizedNodeIDs []string   `json:"authorized_node_ids"`
	CreatedAt         time.Time  `json:"created_at"`
	UpdatedAt         time.Time  `json:"updated_at"`
	LastUsedAt        *time.Time `json:"last_used_at,omitempty"`
}

type cachedClient struct {
	updatedAt time.Time
	client    *docker.Adapter
}

type Service struct {
	db              *gorm.DB
	secrets         *secret.Store
	mu              sync.Mutex
	engineMu        sync.Mutex
	changes         map[string]EngineChange // guarded by mu
	claimMu         sync.Mutex
	clients         map[string]cachedClient
	runtimeGates    map[string]chan struct{}
	clientRevisions map[string]uint64
	closed          bool
	retired         []*docker.Adapter
	probeCancel     context.CancelFunc
	probeWG         sync.WaitGroup
	agents          *agenthub.Hub
}

func (s *Service) Start() {
	s.mu.Lock()
	if s.probeCancel != nil {
		s.mu.Unlock()
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	s.probeCancel = cancel
	s.probeWG.Add(1)
	s.mu.Unlock()
	go func() {
		defer s.probeWG.Done()
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()
		s.ProbeAll(ctx)
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				s.ProbeAll(ctx)
			}
		}
	}()
}

func (s *Service) Stop() {
	s.mu.Lock()
	cancel := s.probeCancel
	s.probeCancel = nil
	s.mu.Unlock()
	if cancel != nil {
		cancel()
		s.probeWG.Wait()
	}
}

func NewService(db *gorm.DB, secrets *secret.Store, bootstrapHost string) (*Service, error) {
	s := &Service{changes: make(map[string]EngineChange), db: db, secrets: secrets, clients: map[string]cachedClient{}, runtimeGates: map[string]chan struct{}{}, clientRevisions: map[string]uint64{}}
	var count int64
	if err := db.Model(&database.Node{}).Count(&count).Error; err != nil {
		return nil, err
	}
	if count == 0 {
		connection := ConnectionUnix
		tlsMode := TLSDisabled
		if strings.HasPrefix(bootstrapHost, "tcp://") {
			connection = ConnectionTCP
			tlsMode = TLSRequired
		}
		row := database.Node{ID: "local", Name: "Local", ConnectionType: connection, Endpoint: bootstrapHost, TLSMode: tlsMode, AllowedBindRootsJSON: "[]", Enabled: true, Status: "unknown"}
		if err := db.Transaction(func(tx *gorm.DB) error {
			if err := tx.Create(&row).Error; err != nil {
				return err
			}
			var group database.NodeGroup
			if err := tx.Where("is_default = ?", true).First(&group).Error; err == nil {
				return tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&database.NodeGroupNode{GroupID: group.ID, NodeID: row.ID}).Error
			} else if err != gorm.ErrRecordNotFound {
				return err
			}
			return nil
		}); err != nil {
			return nil, fmt.Errorf("create default Docker node: %w", err)
		}
	}
	// Upgrade the already-reserved local ownership columns.
	if err := db.Model(&database.DeliveryProject{}).Where("node_id = '' OR node_id IS NULL").Update("node_id", "local").Error; err != nil {
		return nil, err
	}
	var local database.Node
	if err := db.Where("id = ?", "local").First(&local).Error; err != nil {
		return nil, err
	}
	if err := db.Model(&database.Task{}).Where("scope = ? AND (node_id = '' OR node_id IS NULL)", task.ScopeNode).Updates(map[string]any{"node_id": local.ID, "node_name": local.Name}).Error; err != nil {
		return nil, err
	}
	if err := db.Model(&database.Task{}).Where("scope = ? AND node_id = ? AND node_name = ''", task.ScopeNode, local.ID).Update("node_name", local.Name).Error; err != nil {
		return nil, err
	}
	if err := db.Model(&database.AuditLog{}).Where("scope = ? AND (node_id = '' OR node_id IS NULL)", task.ScopeNode).Updates(map[string]any{"node_id": local.ID, "node_name": local.Name}).Error; err != nil {
		return nil, err
	}
	if err := db.Model(&database.AuditLog{}).Where("scope = ? AND node_id = ? AND node_name = ''", task.ScopeNode, local.ID).Update("node_name", local.Name).Error; err != nil {
		return nil, err
	}
	// A legacy owner is only a fallback for projects without explicit targets.
	// Replaying it on every boot would undo a saved target removal.
	if err := db.Exec(`
		INSERT INTO delivery_project_nodes (project_id, node_id, created_at)
		SELECT p.id, p.node_id, CURRENT_TIMESTAMP FROM delivery_projects p
		WHERE NOT EXISTS (SELECT 1 FROM delivery_project_nodes t WHERE t.project_id = p.id)
		ON CONFLICT DO NOTHING`).Error; err != nil {
		return nil, err
	}
	return s, nil
}

func (s *Service) List(ctx context.Context) ([]View, error) {
	var rows []database.Node
	if err := s.db.WithContext(ctx).Order("name ASC").Find(&rows).Error; err != nil {
		return nil, err
	}
	return s.views(ctx, rows)
}

func (s *Service) Get(ctx context.Context, id string) (View, error) {
	row, err := s.row(ctx, id)
	if err != nil {
		return View{}, err
	}
	groupIDs, err := s.groupIDs(ctx, row.ID)
	if err != nil {
		return View{}, err
	}
	result := view(row, groupIDs)
	var enrollment []database.AgentEnrollment
	if err := s.db.WithContext(ctx).Where("node_id = ?", row.ID).Limit(1).Find(&enrollment).Error; err != nil {
		return View{}, err
	}
	if len(enrollment) > 0 {
		result.AgentEnrollment = agentEnrollmentView(enrollment[0])
	}
	s.attachEngineChange(&result)
	return result, nil
}

func (s *Service) Create(ctx context.Context, input Input) (View, error) {
	id, err := newID(input.Name)
	if err != nil {
		return View{}, err
	}
	row, err := s.prepare(ctx, id, input)
	if err != nil {
		return View{}, err
	}
	groupIDs := []uint{}
	if input.GroupIDs != nil {
		groupIDs, err = s.validateGroupIDs(ctx, *input.GroupIDs)
		if err != nil {
			return View{}, err
		}
	}
	row.ID = id
	client, info, latency, err := s.connect(ctx, row)
	if err != nil {
		return View{}, err
	}
	defer client.Close()
	row.EngineID, row.EngineVersion, row.Status, row.LastLatencyMS = info.ID, info.ServerVersion, "online", latency
	now := time.Now()
	row.LastCheckedAt = &now
	s.engineMu.Lock()
	defer s.engineMu.Unlock()
	if err := s.ensureUniqueEngine(ctx, "", info.ID); err != nil {
		return View{}, err
	}
	if err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&row).Error; err != nil {
			return err
		}
		if err := replaceNodeGroups(tx, row.ID, groupIDs); err != nil {
			return err
		}
		if row.TLSCredentialID != nil {
			return tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&database.DockerTLSCredentialNode{CredentialID: *row.TLSCredentialID, NodeID: row.ID}).Error
		}
		return nil
	}); err != nil {
		return View{}, err
	}
	return view(row, groupIDs), nil
}

func (s *Service) Update(ctx context.Context, id string, input Input) (View, error) {
	current, err := s.row(ctx, id)
	if err != nil {
		return View{}, err
	}
	row, err := s.prepare(ctx, id, input)
	if err != nil {
		return View{}, err
	}
	var groupIDs []uint
	if input.GroupIDs != nil {
		groupIDs, err = s.validateGroupIDs(ctx, *input.GroupIDs)
		if err != nil {
			return View{}, err
		}
	}
	row.ID, row.CreatedAt = current.ID, current.CreatedAt
	if current.ConnectionType == ConnectionAgent && input.ConnectionType == ConnectionAgent {
		if err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			if err := tx.Model(&database.Node{}).Where("id = ?", id).Updates(map[string]any{"name": row.Name, "enabled": row.Enabled}).Error; err != nil {
				return err
			}
			if input.GroupIDs != nil {
				return replaceNodeGroups(tx, id, groupIDs)
			}
			return nil
		}); err != nil {
			return View{}, err
		}
		if !row.Enabled && s.agents != nil {
			s.agents.Disconnect(id)
		}
		return s.Get(ctx, id)
	}
	client, info, latency, err := s.connect(ctx, row)
	if err != nil {
		return View{}, err
	}
	defer client.Close()
	s.engineMu.Lock()
	defer s.engineMu.Unlock()
	if err := s.ensureUniqueEngine(ctx, id, info.ID); err != nil {
		return View{}, err
	}
	now := time.Now()
	row.EngineID, row.EngineVersion, row.Status, row.LastLatencyMS, row.LastCheckedAt, row.LastError = info.ID, info.ServerVersion, "online", latency, &now, ""
	if err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		updates := map[string]any{
			"name": row.Name, "connection_type": row.ConnectionType, "endpoint": row.Endpoint, "tls_mode": row.TLSMode,
			"tls_credential_id": row.TLSCredentialID, "enabled": row.Enabled,
			"engine_id": row.EngineID, "engine_version": row.EngineVersion, "status": row.Status, "last_error": "",
			"last_latency_ms": latency, "last_checked_at": now,
		}
		if current.ConnectionType == ConnectionAgent && row.ConnectionType != ConnectionAgent {
			updates["agent_version"], updates["agent_connected_at"] = "", nil
			if err := tx.Model(&database.AgentCredential{}).Where("node_id = ?", id).Update("revoked_at", now).Error; err != nil {
				return err
			}
			if err := tx.Where("node_id = ?", id).Delete(&database.AgentEnrollment{}).Error; err != nil {
				return err
			}
		}
		if err := tx.Model(&database.Node{}).Where("id = ?", id).Updates(updates).Error; err != nil {
			return err
		}
		if input.GroupIDs != nil {
			if err := replaceNodeGroups(tx, id, groupIDs); err != nil {
				return err
			}
		}
		if row.TLSCredentialID != nil {
			return tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&database.DockerTLSCredentialNode{CredentialID: *row.TLSCredentialID, NodeID: id}).Error
		}
		return nil
	}); err != nil {
		return View{}, err
	}
	s.invalidate(id)
	if current.ConnectionType == ConnectionAgent && row.ConnectionType != ConnectionAgent {
		if s.agents != nil {
			s.agents.Remove(id)
		}
	}
	return s.Get(ctx, id)
}

type TargetConflict []string

func (projects TargetConflict) Error() string {
	return "Remove this node from CD targets first: " + strings.Join(projects, ", ")
}

func (s *Service) Delete(ctx context.Context, id string) error {
	return s.DeleteWithOptions(ctx, id, false)
}

func (s *Service) DeleteWithOptions(ctx context.Context, id string, revokeGrants bool) error {
	if id == "local" {
		return errors.New("the default local node cannot be deleted")
	}
	if err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var projects []string
		if err := tx.Table("delivery_project_nodes AS t").
			Joins("LEFT JOIN delivery_projects p ON p.id = t.project_id").
			Where("t.node_id = ?", id).Order("p.name").
			Pluck("COALESCE(p.name, t.project_id::text)", &projects).Error; err != nil {
			return err
		}
		if len(projects) > 0 {
			return TargetConflict(projects)
		}
		for _, grant := range []any{&database.GitCredentialNode{}, &database.RegistryCredentialNode{}, &database.DockerTLSCredentialNode{}} {
			if revokeGrants {
				if err := tx.Where("node_id = ?", id).Delete(grant).Error; err != nil {
					return err
				}
				continue
			}
			var count int64
			if err := tx.Model(grant).Where("node_id = ?", id).Count(&count).Error; err != nil {
				return err
			}
			if count > 0 {
				return errors.New("node is still referenced; remove credential grants first")
			}
		}
		// Keep rule and trigger evidence when the owning node is removed.
		if err := tx.Model(&database.TaskCenterSchedule{}).Where("node_id = ? AND archived_at IS NULL", id).Updates(map[string]any{"archived_at": time.Now().UTC(), "enabled": false, "timer_enabled": false, "next_run_at": nil, "version": gorm.Expr("version + 1")}).Error; err != nil {
			return err
		}
		if err := tx.Where("node_id = ?", id).Delete(&database.AgentEnrollment{}).Error; err != nil {
			return err
		}
		if err := tx.Where("node_id = ?", id).Delete(&database.AgentCredential{}).Error; err != nil {
			return err
		}
		if err := tx.Where("node_id = ?", id).Delete(&database.NodeGroupNode{}).Error; err != nil {
			return err
		}
		result := tx.Delete(&database.Node{}, "id = ?", id)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return gorm.ErrRecordNotFound
		}
		return nil
	}); err != nil {
		return err
	}
	s.invalidate(id)
	if s.agents != nil {
		s.agents.Remove(id)
	}
	return nil
}

func (s *Service) Test(ctx context.Context, id string) (docker.Info, error) {
	started := time.Now()
	client, err := s.Runtime(ctx, id)
	if err != nil {
		s.recordProbe(id, started, docker.Info{}, err)
		return docker.Info{}, err
	}
	info, err := client.Info(ctx)
	if err == nil {
		s.engineMu.Lock()
		defer s.engineMu.Unlock()
		err = s.ensureUniqueEngine(ctx, id, info.ID)
	}
	s.recordProbe(id, started, info, err)
	return info, err
}

func (s *Service) Runtime(ctx context.Context, id string) (*docker.Adapter, error) {
	if !validID.MatchString(id) {
		return nil, errors.New("invalid node ID")
	}
	s.mu.Lock()
	gate := s.runtimeGates[id]
	if gate == nil {
		gate = make(chan struct{}, 1)
		s.runtimeGates[id] = gate
	}
	s.mu.Unlock()
	select {
	case gate <- struct{}{}:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	defer func() { <-gate }()
	row, err := s.row(ctx, id)
	if err != nil {
		return nil, err
	}
	if !row.Enabled {
		return nil, errors.New("Docker node is disabled")
	}
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return nil, errors.New("Docker node service is closed")
	}
	if cached, ok := s.clients[id]; ok && cached.updatedAt.Equal(row.UpdatedAt) {
		s.mu.Unlock()
		return cached.client, nil
	}
	revision := s.clientRevisions[id]
	s.mu.Unlock()
	// Network I/O must not hold the shared cache lock: a slow connection on
	// one node should not block other cards, including already-cached nodes.
	client, _, _, err := s.connect(ctx, row)
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.clientRevisions[id] != revision {
		_ = client.Close()
		return nil, ErrRuntimeChanged
	}
	if old, ok := s.clients[id]; ok {
		// Existing operations may have captured this client. Retire it until
		// process shutdown instead of tearing down active Docker streams.
		s.retired = append(s.retired, old.client)
	}
	s.clients[id] = cachedClient{updatedAt: row.UpdatedAt, client: client}
	return client, nil
}

func (s *Service) ComposeTarget(ctx context.Context, id string) (compose.Target, View, error) {
	row, err := s.row(ctx, id)
	if err != nil {
		return compose.Target{}, View{}, err
	}
	groupIDs, err := s.groupIDs(ctx, row.ID)
	if err != nil {
		return compose.Target{}, View{}, err
	}
	nodeView := view(row, groupIDs)
	if !row.Enabled {
		return compose.Target{}, nodeView, errors.New("Docker node is disabled")
	}
	host := row.Endpoint
	if row.ConnectionType == ConnectionAgent {
		if s.agents == nil {
			return compose.Target{}, nodeView, errors.New("Agent hub is unavailable")
		}
		host, err = s.agents.Endpoint(row.ID)
		if err != nil {
			return compose.Target{}, nodeView, err
		}
	}
	target := compose.Target{NodeID: row.ID, NodeName: row.Name, Host: host, TLSRequired: row.ConnectionType == ConnectionTCP && row.TLSMode == TLSRequired}
	target.RuntimeIdentity = fmt.Sprintf("%s|%d|%v", row.EngineID, row.UpdatedAt.UnixNano(), row.AgentConnectedAt)
	target.RemoteSources = row.ConnectionType != ConnectionUnix
	if target.TLSRequired {
		if row.TLSCredentialID == nil {
			return compose.Target{}, nodeView, errors.New("Docker TLS credential is required")
		}
		var credential database.DockerTLSCredential
		if err := s.db.WithContext(ctx).First(&credential, *row.TLSCredentialID).Error; err != nil {
			return compose.Target{}, nodeView, err
		}
		var grants int64
		if err := s.db.WithContext(ctx).Model(&database.DockerTLSCredentialNode{}).Where("credential_id = ? AND node_id = ?", credential.ID, row.ID).Count(&grants).Error; err != nil {
			return compose.Target{}, nodeView, err
		}
		if grants == 0 {
			return compose.Target{}, nodeView, errors.New("Docker TLS credential is not authorized for this node")
		}
		target.CA, err = s.secrets.Decrypt(credential.CACiphertext)
		if err != nil {
			return compose.Target{}, nodeView, err
		}
		target.Certificate, err = s.secrets.Decrypt(credential.CertificateCiphertext)
		if err != nil {
			return compose.Target{}, nodeView, err
		}
		target.PrivateKey, err = s.secrets.Decrypt(credential.PrivateKeyCiphertext)
		if err != nil {
			return compose.Target{}, nodeView, err
		}
	}
	return target, nodeView, nil
}

func (s *Service) ResolveComposeTarget(ctx context.Context, id string) (compose.Target, error) {
	target, _, err := s.ComposeTarget(ctx, id)
	return target, err
}

// ResolveDeploymentTarget reads the actual Engine platform only when preparing
// an immutable release, rather than adding a network probe to every UI query.
func (s *Service) ResolveDeploymentTarget(ctx context.Context, id string) (compose.Target, error) {
	target, err := s.ResolveComposeTarget(ctx, id)
	if err != nil {
		return target, err
	}
	client, err := s.Runtime(ctx, id)
	if err != nil {
		return target, err
	}
	info, err := client.Info(ctx)
	if err != nil {
		return target, err
	}
	target.OS, target.Architecture = info.OSType, info.Architecture
	switch target.Architecture {
	case "x86_64":
		target.Architecture = "amd64"
	case "aarch64":
		target.Architecture = "arm64"
	case "armv7l":
		target.Architecture = "arm"
		target.Variant = "v7"
	case "armv6l":
		target.Architecture = "arm"
		target.Variant = "v6"
	}
	return target, nil
}

func (s *Service) Close() error {
	s.Stop()
	s.mu.Lock()
	defer s.mu.Unlock()
	s.closed = true
	var first error
	for id, cached := range s.clients {
		if err := cached.client.Close(); err != nil && first == nil {
			first = err
		}
		delete(s.clients, id)
	}
	for _, client := range s.retired {
		if err := client.Close(); err != nil && first == nil {
			first = err
		}
	}
	s.retired = nil
	return first
}

func (s *Service) ProbeAll(ctx context.Context) {
	rows, err := s.List(ctx)
	if err != nil {
		return
	}
	for _, row := range rows {
		if row.Enabled {
			probe, cancel := context.WithTimeout(ctx, 5*time.Second)
			_, _ = s.Test(probe, row.ID)
			cancel()
		}
	}
}

func (s *Service) row(ctx context.Context, id string) (database.Node, error) {
	if !validID.MatchString(id) {
		return database.Node{}, errors.New("invalid node ID")
	}
	var row database.Node
	return row, s.db.WithContext(ctx).Where("id = ?", id).First(&row).Error
}

func (s *Service) prepare(ctx context.Context, id string, input Input) (database.Node, error) {
	input.Name, input.Endpoint = strings.TrimSpace(input.Name), strings.TrimSpace(input.Endpoint)
	if input.ConnectionType == ConnectionAgent {
		if input.Endpoint != "agent://"+id || input.TLSMode != TLSDisabled || input.TLSCredentialID != nil {
			return database.Node{}, errors.New("Agent endpoint is managed by SUMA")
		}
		var current database.Node
		if err := s.db.WithContext(ctx).Where("id = ? AND connection_type = ?", id, ConnectionAgent).First(&current).Error; err != nil {
			return database.Node{}, errors.New("use Agent enrollment to create or migrate an Agent node")
		}
	}
	if input.Name == "" || len(input.Name) > 128 {
		return database.Node{}, errors.New("node name is required and must not exceed 128 characters")
	}
	if err := validateEndpoint(input.ConnectionType, input.Endpoint, input.TLSMode, input.TLSCredentialID); err != nil {
		return database.Node{}, err
	}
	if input.ConnectionType == ConnectionTCP && input.TLSMode == TLSDisabled {
		parsed, _ := url.Parse(input.Endpoint)
		host, _, _ := net.SplitHostPort(parsed.Host)
		if strings.TrimSpace(input.PlaintextConfirmation) != host {
			return database.Node{}, fmt.Errorf("type Docker endpoint IP %q to confirm plaintext TCP", host)
		}
	}
	if input.TLSCredentialID != nil {
		var count int64
		if err := s.db.WithContext(ctx).Model(&database.DockerTLSCredential{}).Where("id = ?", *input.TLSCredentialID).Count(&count).Error; err != nil {
			return database.Node{}, err
		}
		if count == 0 {
			return database.Node{}, errors.New("Docker TLS credential not found")
		}
	}
	return database.Node{ID: id, Name: input.Name, ConnectionType: input.ConnectionType, Endpoint: input.Endpoint, TLSMode: input.TLSMode, TLSCredentialID: input.TLSCredentialID, AllowedBindRootsJSON: "[]", Enabled: input.Enabled, Status: "unknown"}, nil
}

func validateEndpoint(connection, endpoint, tlsMode string, credentialID *uint) error {
	parsed, err := url.Parse(endpoint)
	if err != nil {
		return errors.New("invalid Docker endpoint")
	}
	switch connection {
	case ConnectionUnix:
		if parsed.Scheme != "unix" || parsed.Host != "" || parsed.Path == "" || !filepath.IsAbs(parsed.Path) || parsed.RawQuery != "" || parsed.Fragment != "" || parsed.User != nil {
			return errors.New("Unix nodes require an absolute unix:// endpoint")
		}
		if tlsMode != TLSDisabled || credentialID != nil {
			return errors.New("Unix nodes do not use TLS credentials")
		}
	case ConnectionTCP:
		if parsed.Scheme != "tcp" || parsed.Host == "" || (parsed.Path != "" && parsed.Path != "/") || parsed.RawQuery != "" || parsed.Fragment != "" || parsed.User != nil {
			return errors.New("TCP nodes require a tcp://host:port endpoint")
		}
		host, _, err := net.SplitHostPort(parsed.Host)
		if err != nil {
			return errors.New("TCP nodes require an explicit port")
		}
		if tlsMode == TLSRequired && credentialID == nil {
			return errors.New("mTLS TCP nodes require a Docker TLS credential")
		}
		if tlsMode == TLSDisabled {
			ip := net.ParseIP(host)
			if !strings.EqualFold(host, "localhost") && (ip == nil || (!ip.IsLoopback() && !ip.IsPrivate() && !tailscaleIPv4.Contains(ip))) {
				return errors.New("plaintext Docker TCP is allowed only on loopback, private network, or Tailscale addresses")
			}
			if credentialID != nil {
				return errors.New("plaintext TCP nodes cannot select a TLS credential")
			}
		} else if tlsMode != TLSRequired {
			return errors.New("TLS mode must be required or disabled")
		}
	case ConnectionAgent:
		if parsed.Scheme != "agent" || parsed.Host == "" || parsed.Path != "" || parsed.RawQuery != "" || parsed.Fragment != "" || tlsMode != TLSDisabled || credentialID != nil {
			return errors.New("Agent endpoint is managed by SUMA")
		}
	default:
		return errors.New("connection type must be unix, tcp, or agent")
	}
	return nil
}

func (s *Service) connect(ctx context.Context, row database.Node) (*docker.Adapter, docker.Info, int64, error) {
	var client *docker.Adapter
	var err error
	if row.ConnectionType == ConnectionAgent {
		if s.agents == nil || !s.agents.Connected(row.ID) {
			return nil, docker.Info{}, 0, errors.New("Agent is offline")
		}
		var endpoint string
		endpoint, err = s.agents.Endpoint(row.ID)
		if err == nil {
			client, err = docker.New(endpoint)
		}
	} else if row.ConnectionType == ConnectionTCP && row.TLSMode == TLSRequired {
		if row.TLSCredentialID == nil {
			return nil, docker.Info{}, 0, errors.New("Docker TLS credential is required")
		}
		var credential database.DockerTLSCredential
		if err := s.db.WithContext(ctx).First(&credential, *row.TLSCredentialID).Error; err != nil {
			return nil, docker.Info{}, 0, errors.New("Docker TLS credential not found")
		}
		var grant int64
		if err := s.db.WithContext(ctx).Model(&database.DockerTLSCredentialNode{}).Where("credential_id = ? AND node_id = ?", credential.ID, row.ID).Count(&grant).Error; err != nil {
			return nil, docker.Info{}, 0, err
		}
		// New nodes are granted atomically after this preflight, so absence is
		// accepted until the node row exists. Existing nodes must remain granted.
		var existing int64
		_ = s.db.Model(&database.Node{}).Where("id = ?", row.ID).Count(&existing).Error
		if existing > 0 && grant == 0 {
			return nil, docker.Info{}, 0, errors.New("Docker TLS credential is not authorized for this node")
		}
		ca, err := s.secrets.Decrypt(credential.CACiphertext)
		if err != nil {
			return nil, docker.Info{}, 0, err
		}
		cert, err := s.secrets.Decrypt(credential.CertificateCiphertext)
		if err != nil {
			return nil, docker.Info{}, 0, err
		}
		key, err := s.secrets.Decrypt(credential.PrivateKeyCiphertext)
		if err != nil {
			return nil, docker.Info{}, 0, err
		}
		client, err = docker.NewTLS(row.Endpoint, ca, cert, key)
	} else {
		client, err = docker.New(row.Endpoint)
	}
	if err != nil {
		return nil, docker.Info{}, 0, err
	}
	started := time.Now()
	pingCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if err := client.Ping(pingCtx); err != nil {
		_ = client.Close()
		return nil, docker.Info{}, 0, err
	}
	info, err := client.Info(pingCtx)
	if err != nil {
		_ = client.Close()
		return nil, docker.Info{}, 0, err
	}
	if row.ConnectionType == ConnectionAgent && info.ID != row.EngineID {
		_ = client.Close()
		return nil, docker.Info{}, 0, errors.New("Agent Docker Engine ID does not match the node")
	}
	return client, info, time.Since(started).Milliseconds(), nil
}

func (s *Service) ensureUniqueEngine(ctx context.Context, excludeID, engineID string) error {
	if engineID == "" {
		return nil
	}
	query := s.db.WithContext(ctx).Model(&database.Node{}).Where("engine_id = ?", engineID)
	if excludeID != "" {
		query = query.Where("id <> ?", excludeID)
	}
	var count int64
	if err := query.Count(&count).Error; err != nil {
		return err
	}
	if count > 0 {
		return errors.New("this Docker Engine is already registered")
	}
	return nil
}

func (s *Service) recordProbe(id string, started time.Time, info docker.Info, probeErr error) {
	now := time.Now()
	updates := map[string]any{"last_checked_at": now, "last_latency_ms": time.Since(started).Milliseconds()}
	if probeErr != nil {
		updates["status"], updates["last_error"] = "offline", probeErr.Error()
	} else {
		updates["status"], updates["last_error"], updates["engine_id"], updates["engine_version"] = "online", "", info.ID, info.ServerVersion
	}
	query := s.db.Model(&database.Node{}).Where("id = ? AND NOT (connection_type = ? AND status = ?)", id, ConnectionAgent, "incompatible")
	if probeErr == nil {
		// A probe started before replacement must not restore the old identity.
		query = query.Where("connection_type <> ? OR engine_id = ?", ConnectionAgent, info.ID)
	}
	_ = query.UpdateColumns(updates).Error
}

func (s *Service) invalidate(id string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.clientRevisions[id]++
	if cached, ok := s.clients[id]; ok {
		s.retired = append(s.retired, cached.client)
		delete(s.clients, id)
	}
}

func view(row database.Node, groupIDs []uint) View {
	if groupIDs == nil {
		groupIDs = []uint{}
	}
	return View{ID: row.ID, Name: row.Name, ConnectionType: row.ConnectionType, Endpoint: row.Endpoint, TLSMode: row.TLSMode, TLSCredentialID: row.TLSCredentialID, Enabled: row.Enabled, EngineID: row.EngineID, EngineVersion: row.EngineVersion, Status: row.Status, LastError: row.LastError, LastLatencyMS: row.LastLatencyMS, LastCheckedAt: row.LastCheckedAt, AgentVersion: row.AgentVersion, AgentConnectedAt: row.AgentConnectedAt, CreatedAt: row.CreatedAt, UpdatedAt: row.UpdatedAt, GroupIDs: groupIDs}
}

func (s *Service) views(ctx context.Context, rows []database.Node) ([]View, error) {
	ids := make([]string, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.ID)
	}
	var memberships []database.NodeGroupNode
	if len(ids) > 0 {
		if err := s.db.WithContext(ctx).Where("node_id IN ?", ids).Order("group_id ASC").Find(&memberships).Error; err != nil {
			return nil, err
		}
	}
	byNode := make(map[string][]uint, len(rows))
	for _, membership := range memberships {
		byNode[membership.NodeID] = append(byNode[membership.NodeID], membership.GroupID)
	}
	var enrollments []database.AgentEnrollment
	if len(ids) > 0 {
		if err := s.db.WithContext(ctx).Where("node_id IN ?", ids).Find(&enrollments).Error; err != nil {
			return nil, err
		}
	}
	enrollmentByNode := make(map[string]*AgentEnrollmentView, len(enrollments))
	for _, enrollment := range enrollments {
		enrollmentByNode[enrollment.NodeID] = agentEnrollmentView(enrollment)
	}
	result := make([]View, 0, len(rows))
	for _, row := range rows {
		item := view(row, byNode[row.ID])
		item.AgentEnrollment = enrollmentByNode[row.ID]
		s.attachEngineChange(&item)
		result = append(result, item)
	}
	return result, nil
}

func (s *Service) groupIDs(ctx context.Context, nodeID string) ([]uint, error) {
	var rows []database.NodeGroupNode
	if err := s.db.WithContext(ctx).Where("node_id = ?", nodeID).Order("group_id ASC").Find(&rows).Error; err != nil {
		return nil, err
	}
	ids := make([]uint, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.GroupID)
	}
	return ids, nil
}

func (s *Service) validateGroupIDs(ctx context.Context, values []uint) ([]uint, error) {
	unique := make(map[uint]struct{}, len(values))
	for _, id := range values {
		if id == 0 {
			return nil, errors.New("invalid node group ID")
		}
		unique[id] = struct{}{}
	}
	ids := make([]uint, 0, len(unique))
	for id := range unique {
		ids = append(ids, id)
	}
	sort.Slice(ids, func(i, j int) bool { return ids[i] < ids[j] })
	if len(ids) == 0 {
		return ids, nil
	}
	var count int64
	if err := s.db.WithContext(ctx).Model(&database.NodeGroup{}).Where("id IN ?", ids).Count(&count).Error; err != nil {
		return nil, err
	}
	if count != int64(len(ids)) {
		return nil, errors.New("one or more node groups do not exist")
	}
	return ids, nil
}

func replaceNodeGroups(tx *gorm.DB, nodeID string, groupIDs []uint) error {
	if err := tx.Where("node_id = ?", nodeID).Delete(&database.NodeGroupNode{}).Error; err != nil {
		return err
	}
	for _, groupID := range groupIDs {
		if err := tx.Create(&database.NodeGroupNode{GroupID: groupID, NodeID: nodeID}).Error; err != nil {
			return err
		}
	}
	return nil
}

func newID(name string) (string, error) {
	base := strings.ToLower(strings.TrimSpace(name))
	base = regexp.MustCompile(`[^a-z0-9]+`).ReplaceAllString(base, "-")
	base = strings.Trim(base, "-")
	if len(base) > 48 {
		base = base[:48]
	}
	if base == "" {
		base = "node"
	}
	value := make([]byte, 4)
	if _, err := rand.Read(value); err != nil {
		return "", err
	}
	return base + "-" + hex.EncodeToString(value), nil
}
