package database

import "time"

type User struct {
	ID                 uint   `gorm:"primaryKey"`
	Username           string `gorm:"uniqueIndex;size:64;not null"`
	Nickname           string `gorm:"size:64;not null;default:''"`
	Email              string `gorm:"size:254;not null;default:''"`
	PasswordHash       string `gorm:"not null"`
	AvatarData         []byte
	AvatarMIME         string `gorm:"size:32;not null;default:''"`
	AvatarUpdatedAt    *time.Time
	TOTPEnabled        bool       `gorm:"not null;default:false"`
	TOTPSecret         []byte     `json:"-"`
	TOTPLastCounter    int64      `gorm:"not null;default:0"`
	TOTPFailedAttempts int        `gorm:"not null;default:0"`
	TOTPLockedUntil    *time.Time `gorm:"index"`
	PasskeyUserHandle  []byte     `gorm:"uniqueIndex" json:"-"`
	CreatedAt          time.Time
	UpdatedAt          time.Time
}

type Session struct {
	ID        uint      `gorm:"primaryKey"`
	TokenHash string    `gorm:"uniqueIndex;size:64;not null"`
	UserID    uint      `gorm:"index;not null"`
	User      User      `gorm:"constraint:OnDelete:CASCADE"`
	ExpiresAt time.Time `gorm:"index;not null"`
	CreatedAt time.Time
}

type LoginChallenge struct {
	ID        uint      `gorm:"primaryKey"`
	TokenHash string    `gorm:"uniqueIndex;size:64;not null"`
	UserID    uint      `gorm:"index;not null"`
	Username  string    `gorm:"size:254;not null"`
	IP        string    `gorm:"size:64"`
	Attempts  int       `gorm:"not null;default:0"`
	ExpiresAt time.Time `gorm:"index;not null"`
	CreatedAt time.Time
}

type TwoFactorEnrollment struct {
	UserID       uint      `gorm:"primaryKey"`
	SecretCipher []byte    `json:"-"`
	ExpiresAt    time.Time `gorm:"index;not null"`
	CreatedAt    time.Time
	UpdatedAt    time.Time
}

type TwoFactorRecoveryCode struct {
	ID        uint   `gorm:"primaryKey"`
	UserID    uint   `gorm:"index;not null"`
	CodeHash  string `gorm:"not null" json:"-"`
	CreatedAt time.Time
}

type PasskeyCredential struct {
	ID             uint   `gorm:"primaryKey"`
	UserID         uint   `gorm:"index;not null"`
	CredentialID   []byte `gorm:"uniqueIndex;not null" json:"-"`
	Name           string `gorm:"size:64;not null"`
	CredentialJSON []byte `gorm:"not null" json:"-"`
	LastUsedAt     *time.Time
	CreatedAt      time.Time
	UpdatedAt      time.Time
}

type WebAuthnCeremony struct {
	ID          uint      `gorm:"primaryKey"`
	TokenHash   string    `gorm:"uniqueIndex;size:64;not null"`
	UserID      uint      `gorm:"index;not null;default:0"`
	Kind        string    `gorm:"size:16;not null"`
	Name        string    `gorm:"size:64;not null;default:''"`
	SessionJSON []byte    `gorm:"not null" json:"-"`
	RPID        string    `gorm:"size:253;not null"`
	Origin      string    `gorm:"size:512;not null"`
	ExpiresAt   time.Time `gorm:"index;not null"`
	CreatedAt   time.Time
}

type Setting struct {
	Key       string `gorm:"primaryKey;size:128"`
	Value     string `gorm:"not null"`
	UpdatedAt time.Time
}

// Cleanup records contain application configuration and historical operation
// evidence, never the source of current Docker resource state.
type CleanupPolicy struct {
	NodeID       string `gorm:"primaryKey;size:64"`
	Version      uint64 `gorm:"not null"`
	Enabled      bool   `gorm:"index;not null"`
	ConfigJSON   string `gorm:"not null"`
	AuthorizedBy *uint
	AuthorizedAt *time.Time
	NextRunAt    *time.Time `gorm:"index"`
	CreatedAt    time.Time
	UpdatedAt    time.Time
}

type CleanupRun struct {
	ID            string     `gorm:"primaryKey;size:64" json:"id"`
	NodeID        string     `gorm:"index;uniqueIndex:idx_cleanup_occurrence;size:64;not null" json:"node_id"`
	NodeName      string     `json:"node_name"`
	PolicyVersion uint64     `json:"policy_version"`
	PolicyJSON    string     `json:"-"`
	Trigger       string     `json:"trigger"`
	ScheduledFor  *time.Time `gorm:"uniqueIndex:idx_cleanup_occurrence" json:"scheduled_for,omitempty"`
	TaskID        string     `gorm:"index;size:64" json:"task_id,omitempty"`
	UserID        *uint      `json:"user_id,omitempty"`
	AuthorizedBy  *uint      `json:"authorized_by,omitempty"`
	Status        string     `gorm:"index;size:32" json:"status"`
	Message       string     `json:"message"`
	ResultJSON    string     `json:"-"`
	StartedAt     *time.Time `json:"started_at,omitempty"`
	FinishedAt    *time.Time `json:"finished_at,omitempty"`
	CreatedAt     time.Time  `json:"created_at"`
}

// SchemaMigration records one-time data migrations without exposing internal
// markers through the user-facing settings service.
type SchemaMigration struct {
	Key       string `gorm:"primaryKey;size:128"`
	AppliedAt time.Time
}

// Node is a Docker Engine endpoint managed by this SUMA control plane.
// Runtime Docker state is never persisted here; the status fields only record
// the result of the most recent connectivity probe.
type Node struct {
	ID                   string     `gorm:"primaryKey;size:64" json:"id"`
	Name                 string     `gorm:"uniqueIndex;size:128;not null" json:"name"`
	ConnectionType       string     `gorm:"size:16;not null" json:"connection_type"`
	Endpoint             string     `gorm:"size:1024;not null" json:"endpoint"`
	TLSMode              string     `gorm:"size:16;not null;default:required" json:"tls_mode"`
	TLSCredentialID      *uint      `gorm:"index" json:"tls_credential_id,omitempty"`
	AllowedBindRootsJSON string     `gorm:"not null;default:'[]'" json:"-"`
	Enabled              bool       `gorm:"not null;default:true" json:"enabled"`
	EngineID             string     `gorm:"size:128;index" json:"engine_id,omitempty"`
	EngineVersion        string     `gorm:"size:64" json:"engine_version,omitempty"`
	Status               string     `gorm:"size:16;not null;default:unknown" json:"status"`
	LastError            string     `json:"last_error,omitempty"`
	LastLatencyMS        int64      `json:"last_latency_ms,omitempty"`
	LastCheckedAt        *time.Time `json:"last_checked_at,omitempty"`
	AgentVersion         string     `gorm:"size:64" json:"agent_version,omitempty"`
	AgentConnectedAt     *time.Time `json:"agent_connected_at,omitempty"`
	CreatedAt            time.Time  `json:"created_at"`
	UpdatedAt            time.Time  `json:"updated_at"`
}

// AgentEnrollment reserves either a new node or an in-place migration.
// Only hashes of short-lived enrollment tokens are stored.
type AgentEnrollment struct {
	NodeID     string    `gorm:"primaryKey;size:64"`
	TokenHash  string    `gorm:"uniqueIndex;size:64;not null"`
	ExpiresAt  time.Time `gorm:"not null"`
	ConsumedAt *time.Time
	LastError  string
	CreatedAt  time.Time
	UpdatedAt  time.Time
}

// AgentCredential remains valid until revoked or replaced by a new pairing.
// Only the credential hash is stored by the control plane.
type AgentCredential struct {
	NodeID     string `gorm:"primaryKey;size:64"`
	SecretHash string `gorm:"size:64;not null"`
	RevokedAt  *time.Time
	CreatedAt  time.Time
	UpdatedAt  time.Time
}

// NodeGroup is an organizational layer above Docker nodes. Groups never own
// runtime state and are not an execution or authorization boundary.
type NodeGroup struct {
	ID          uint      `gorm:"primaryKey" json:"id"`
	Name        string    `gorm:"size:128;not null" json:"name"`
	Description string    `gorm:"size:512;not null;default:''" json:"description"`
	IsDefault   bool      `gorm:"index;not null;default:false" json:"is_default"`
	CreatedAt   time.Time `json:"created_at"`
	UpdatedAt   time.Time `json:"updated_at"`
}

type NodeGroupNode struct {
	GroupID   uint      `gorm:"primaryKey;index" json:"group_id"`
	NodeID    string    `gorm:"primaryKey;size:64;index" json:"node_id"`
	CreatedAt time.Time `json:"created_at"`
}

type DockerTLSCredential struct {
	ID                    uint       `gorm:"primaryKey" json:"id"`
	Name                  string     `gorm:"uniqueIndex;size:128;not null" json:"name"`
	CACiphertext          []byte     `json:"-"`
	CertificateCiphertext []byte     `json:"-"`
	PrivateKeyCiphertext  []byte     `json:"-"`
	Fingerprint           string     `gorm:"size:64" json:"fingerprint"`
	CreatedAt             time.Time  `json:"created_at"`
	UpdatedAt             time.Time  `json:"updated_at"`
	LastUsedAt            *time.Time `json:"last_used_at,omitempty"`
}

type DockerTLSCredentialNode struct {
	CredentialID uint   `gorm:"primaryKey"`
	NodeID       string `gorm:"primaryKey;size:64"`
}

type GitCredentialNode struct {
	CredentialID uint   `gorm:"primaryKey"`
	NodeID       string `gorm:"primaryKey;size:64"`
}

type RegistryCredentialNode struct {
	CredentialID uint   `gorm:"primaryKey"`
	NodeID       string `gorm:"primaryKey;size:64"`
}

type DeliveryProjectNode struct {
	ProjectID uint      `gorm:"primaryKey" json:"project_id"`
	NodeID    string    `gorm:"primaryKey;size:64" json:"node_id"`
	CreatedAt time.Time `json:"created_at"`
}

type DeliveryProjectRegistryCredential struct {
	ProjectID    uint `gorm:"primaryKey"`
	CredentialID uint `gorm:"primaryKey"`
}

type DeliveryReleaseDeployment struct {
	ID                uint                        `gorm:"primaryKey" json:"id"`
	ReleaseID         uint                        `gorm:"index;uniqueIndex:idx_release_node;not null" json:"release_id"`
	NodeID            string                      `gorm:"size:64;index;uniqueIndex:idx_release_node;not null" json:"node_id"`
	NodeName          string                      `gorm:"size:128;not null" json:"node_name"`
	TaskID            string                      `gorm:"size:36;index" json:"task_id,omitempty"`
	Status            string                      `gorm:"size:32;index;not null" json:"status"`
	PreviousReleaseID *uint                       `gorm:"index" json:"previous_release_id,omitempty"`
	FailureReason     string                      `json:"failure_reason,omitempty"`
	RollbackResult    string                      `gorm:"size:32" json:"rollback_result,omitempty"`
	HealthSummary     string                      `json:"health_summary,omitempty"`
	StartedAt         *time.Time                  `json:"started_at,omitempty"`
	FinishedAt        *time.Time                  `json:"finished_at,omitempty"`
	CreatedAt         time.Time                   `json:"created_at"`
	UpdatedAt         time.Time                   `json:"updated_at"`
	Attempts          []DeliveryDeploymentAttempt `gorm:"-" json:"attempts,omitempty"`
	Progress          int                         `gorm:"-" json:"progress,omitempty"`
	Message           string                      `gorm:"-" json:"message,omitempty"`
}

type DeliveryDeploymentAttempt struct {
	TargetRecordID   *uint      `json:"target_record_id,omitempty"`
	RecordID         *uint      `gorm:"index" json:"record_id,omitempty"`
	PreviousRecordID *uint      `json:"previous_record_id,omitempty"`
	NodeID           string     `gorm:"size:64" json:"node_id"`
	NodeName         string     `gorm:"size:128" json:"node_name"`
	ID               uint       `gorm:"primaryKey" json:"id"`
	DeploymentID     uint       `gorm:"index;not null" json:"deployment_id"`
	Operation        string     `gorm:"size:32;index;not null" json:"operation"`
	TargetReleaseID  uint       `gorm:"index;not null" json:"target_release_id"`
	TaskID           string     `gorm:"size:36;index" json:"task_id,omitempty"`
	Status           string     `gorm:"size:32;index;not null" json:"status"`
	FailureReason    string     `json:"failure_reason,omitempty"`
	HealthSummary    string     `json:"health_summary,omitempty"`
	StartedAt        *time.Time `json:"started_at,omitempty"`
	FinishedAt       *time.Time `json:"finished_at,omitempty"`
	CreatedAt        time.Time  `json:"created_at"`
	UpdatedAt        time.Time  `json:"updated_at"`
	Progress         int        `gorm:"-" json:"progress,omitempty"`
	Message          string     `gorm:"-" json:"message,omitempty"`
}

type RemediationCapabilities struct {
	SourceRecordID        *uint    `json:"source_record_id,omitempty"`
	RetryFailedNodeIDs    []string `json:"retry_failed_node_ids"`
	RollbackFailedNodeIDs []string `json:"rollback_failed_node_ids"`
}

type DeliveryTargetState struct {
	ActiveRecordID  *uint     `gorm:"index" json:"active_record_id,omitempty"`
	ProjectID       uint      `gorm:"primaryKey" json:"project_id"`
	NodeID          string    `gorm:"primaryKey;size:64" json:"node_id"`
	ActiveReleaseID *uint     `gorm:"index" json:"active_release_id,omitempty"`
	ObservedCommit  string    `gorm:"size:64" json:"observed_commit,omitempty"`
	HealthSummary   string    `json:"health_summary,omitempty"`
	UpdatedAt       time.Time `json:"updated_at"`
}

// DeliveryProject is the aggregate root for continuous delivery. It is
// intentionally independent from the Docker-label Compose inventory: Compose
// is a deployment adapter used by a release, not the identity or lifecycle owner of CD.
type DeliveryProject struct {
	InitialApplicationRequired bool
	ID                         uint   `gorm:"primaryKey"`
	NodeID                     string `gorm:"size:64;not null;default:local;index"`
	Name                       string `gorm:"uniqueIndex;size:128;not null"`
	DeploymentName             string `gorm:"size:128;not null"`
	GitCloneURL                string
	GitCredentialID            *uint  `gorm:"index"`
	GitConnectionID            *uint  `gorm:"index"`
	RemoteRepoID               string `gorm:"size:128;not null;default:''"`
	RemoteRepoFullName         string `gorm:"size:256;not null;default:''"`
	GitRefType                 string `gorm:"size:16"`
	GitRef                     string
	ComposeFilesJSON           string
	EnvironmentFile            string
	EnvironmentFilesJSON       string `gorm:"not null;default:'[]'"`
	EnvironmentCiphertext      []byte `json:"-"`
	ReconcileMode              string `gorm:"size:16;not null;default:manual"`
	AutomationEnabled          bool   `gorm:"not null;default:true"`
	SyncIntervalSeconds        int    `gorm:"not null;default:300"`
	DesiredCommit              string `gorm:"size:64"`
	ObservedCommit             string `gorm:"size:64"`
	ActiveCommit               string `gorm:"size:64"`
	ActiveReleaseID            *uint  `gorm:"index"`
	AutoRollback               bool
	DeploymentTimeout          int    `gorm:"not null;default:120"`
	WebhookID                  string `gorm:"size:64;uniqueIndex:idx_delivery_webhook_id,where:webhook_id <> ''"`
	WebhookSecret              []byte `json:"-"`
	WebhookEnabled             bool
	LastSyncAt                 *time.Time `gorm:"index"`
	CreatedAt                  time.Time
	UpdatedAt                  time.Time
}

type GitCredential struct {
	ID                   uint       `gorm:"primaryKey" json:"id"`
	Name                 string     `gorm:"uniqueIndex;size:128;not null" json:"name"`
	AuthType             string     `gorm:"size:32;not null" json:"auth_type"`
	Username             string     `gorm:"size:256" json:"username,omitempty"`
	SecretCiphertext     []byte     `json:"-"`
	PrivateKeyCiphertext []byte     `json:"-"`
	PassphraseCiphertext []byte     `json:"-"`
	KnownHostsCiphertext []byte     `json:"-"`
	CACiphertext         []byte     `json:"-"`
	Fingerprint          string     `gorm:"size:64" json:"fingerprint,omitempty"`
	CreatedAt            time.Time  `json:"created_at"`
	UpdatedAt            time.Time  `json:"updated_at"`
	LastUsedAt           *time.Time `json:"last_used_at,omitempty"`
	UsedBy               int64      `gorm:"-" json:"used_by"`
	AuthorizedNodeIDs    []string   `gorm:"-" json:"authorized_node_ids"`
}

type DeliveryProjectGitCredential struct {
	ID                   uint      `gorm:"primaryKey" json:"-"`
	ProjectID            uint      `gorm:"uniqueIndex;not null" json:"-"`
	Name                 string    `gorm:"size:128;not null" json:"name"`
	AuthType             string    `gorm:"size:32;not null" json:"auth_type"`
	Username             string    `gorm:"size:256" json:"username,omitempty"`
	SecretCiphertext     []byte    `json:"-"`
	PrivateKeyCiphertext []byte    `json:"-"`
	PassphraseCiphertext []byte    `json:"-"`
	KnownHostsCiphertext []byte    `json:"-"`
	CACiphertext         []byte    `json:"-"`
	Fingerprint          string    `gorm:"size:64" json:"fingerprint,omitempty"`
	CreatedAt            time.Time `json:"created_at"`
	UpdatedAt            time.Time `json:"updated_at"`
}

type RegistryCredential struct {
	ID                uint       `gorm:"primaryKey" json:"id"`
	Name              string     `gorm:"uniqueIndex;size:128;not null" json:"name"`
	ServerAddress     string     `gorm:"size:512;not null" json:"server_address"`
	AuthType          string     `gorm:"size:32;not null" json:"auth_type"`
	Username          string     `gorm:"size:256" json:"username,omitempty"`
	SecretCiphertext  []byte     `json:"-"`
	Fingerprint       string     `gorm:"size:64" json:"fingerprint,omitempty"`
	CreatedAt         time.Time  `json:"created_at"`
	UpdatedAt         time.Time  `json:"updated_at"`
	LastUsedAt        *time.Time `json:"last_used_at,omitempty"`
	AuthorizedNodeIDs []string   `gorm:"-" json:"authorized_node_ids"`
}

type DeliveryRelease struct {
	LegacySnapshotJSON    *string                     `gorm:"type:jsonb" json:"-"`
	CanonicalReleaseID    *uint                       `gorm:"index" json:"canonical_release_id,omitempty"`
	LatestRecordID        *uint                       `gorm:"index" json:"latest_record_id,omitempty"`
	ID                    uint                        `gorm:"primaryKey" json:"id"`
	ProjectID             uint                        `gorm:"index;not null" json:"project_id"`
	RepositoryURL         string                      `json:"repository_url"`
	GitRef                string                      `json:"git_ref"`
	CommitSHA             string                      `gorm:"size:64;index;not null" json:"commit_sha"`
	CommitMessage         string                      `json:"commit_message"`
	CommitAuthor          string                      `json:"commit_author"`
	ConfigHash            string                      `gorm:"size:64;index" json:"config_hash"`
	ImageReferences       string                      `json:"image_references"`
	TaskID                string                      `gorm:"size:36;index" json:"task_id,omitempty"`
	Status                string                      `gorm:"size:32;index;not null" json:"status"`
	TriggerType           string                      `gorm:"size:32;not null" json:"trigger_type"`
	TriggerActor          string                      `json:"trigger_actor"`
	PreviousReleaseID     *uint                       `gorm:"index" json:"previous_release_id,omitempty"`
	WorktreePath          string                      `json:"-"`
	ComposeFilesJSON      string                      `json:"compose_files"`
	EnvironmentFile       string                      `json:"environment_file,omitempty"`
	EnvironmentFilesJSON  string                      `gorm:"not null;default:'[]'" json:"environment_files,omitempty"`
	EnvironmentCiphertext []byte                      `json:"-"`
	ApprovedBy            *uint                       `gorm:"index" json:"approved_by,omitempty"`
	ApprovedByName        string                      `gorm:"-" json:"approved_by_name,omitempty"`
	ApprovedAt            *time.Time                  `json:"approved_at,omitempty"`
	StartedAt             *time.Time                  `json:"started_at,omitempty"`
	FinishedAt            *time.Time                  `json:"finished_at,omitempty"`
	FailureReason         string                      `json:"failure_reason,omitempty"`
	HealthSummary         string                      `json:"health_summary,omitempty"`
	CreatedAt             time.Time                   `json:"created_at"`
	UpdatedAt             time.Time                   `json:"updated_at"`
	Deployments           []DeliveryReleaseDeployment `gorm:"-" json:"deployments,omitempty"`
	Remediation           RemediationCapabilities     `gorm:"-" json:"remediation"`
}

type GitWebhookDelivery struct {
	ID            uint   `gorm:"primaryKey"`
	Format        string `gorm:"size:16;not null"`
	HookID        string `gorm:"size:64;not null;index:idx_hook_delivery,unique"`
	DeliveryID    string `gorm:"size:128;not null;index:idx_hook_delivery,unique"`
	Event         string `gorm:"size:64"`
	Repository    string
	GitRef        string
	CommitSHA     string `gorm:"size:64"`
	Status        string `gorm:"size:32;not null"`
	FailureReason string
	CreatedAt     time.Time `gorm:"index"`
	ProcessedAt   *time.Time
}

type Task struct {
	ID           string     `gorm:"primaryKey;size:36" json:"id"`
	Scope        string     `gorm:"size:24;not null;default:node;index" json:"scope"`
	NodeID       string     `gorm:"size:64;not null;default:'';index" json:"node_id,omitempty"`
	NodeName     string     `gorm:"size:128" json:"node_name,omitempty"`
	Type         string     `gorm:"size:64;not null" json:"type"`
	Name         string     `gorm:"not null" json:"name"`
	Status       string     `gorm:"size:16;not null;index" json:"status"`
	Progress     int        `gorm:"not null;default:0" json:"progress"`
	Message      string     `json:"message"`
	Params       JSONB      `gorm:"type:jsonb" json:"params,omitempty"`
	Result       JSONB      `gorm:"type:jsonb" json:"result,omitempty"`
	ResultError  string     `gorm:"not null;default:''" json:"result_error,omitempty"`
	ParentTaskID string     `gorm:"size:36;index" json:"parent_task_id,omitempty"`
	CreatedAt    time.Time  `json:"created_at"`
	StartedAt    *time.Time `json:"started_at,omitempty"`
	FinishedAt   *time.Time `json:"finished_at,omitempty"`
}

type TaskLog struct {
	ID        uint      `gorm:"primaryKey" json:"id"`
	TaskID    string    `gorm:"size:36;not null;index" json:"task_id"`
	Level     string    `gorm:"size:16;not null;default:info" json:"level"`
	Message   string    `gorm:"not null" json:"message"`
	CreatedAt time.Time `gorm:"index" json:"created_at"`
}

type TaskStep struct {
	TaskID    string    `gorm:"primaryKey;size:36" json:"-"`
	StepID    string    `gorm:"primaryKey;size:128" json:"id"`
	Status    string    `gorm:"size:128;not null" json:"status"`
	Current   int64     `gorm:"not null;default:0" json:"current"`
	Total     int64     `gorm:"not null;default:0" json:"total"`
	Progress  int       `gorm:"not null;default:0" json:"progress"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

type AuditLog struct {
	ID           uint      `gorm:"primaryKey" json:"id"`
	Scope        string    `gorm:"size:24;not null;default:node;index" json:"scope"`
	NodeID       string    `gorm:"size:64;not null;default:'';index" json:"node_id,omitempty"`
	NodeName     string    `gorm:"size:128" json:"node_name,omitempty"`
	UserID       *uint     `gorm:"index" json:"user_id,omitempty"`
	Action       string    `gorm:"size:64;not null;index" json:"action"`
	ResourceType string    `gorm:"size:64" json:"resource_type"`
	ResourceName string    `json:"resource_name"`
	IP           string    `gorm:"size:64" json:"ip"`
	Result       string    `gorm:"size:16;not null" json:"result"`
	TaskID       string    `gorm:"size:36;index" json:"task_id,omitempty"`
	ReleaseID    *uint     `gorm:"index" json:"release_id,omitempty"`
	Source       string    `gorm:"size:24;index" json:"source,omitempty"`
	Details      string    `json:"details,omitempty"`
	CreatedAt    time.Time `json:"created_at"`
}

// FileRevision contains SUMA-owned encrypted editor history, never Docker state.
type FileRevision struct {
	ID          uint   `gorm:"primaryKey"`
	NodeID      string `gorm:"size:64;not null;index:idx_file_revision"`
	ContainerID string `gorm:"size:128;not null;index:idx_file_revision"`
	Path        string `gorm:"not null;index:idx_file_revision"`
	Hash        string `gorm:"size:64;not null"`
	Ciphertext  []byte `gorm:"not null"`
	UserID      *uint
	Baseline    bool
	State       string    `gorm:"size:16;not null;index"`
	CreatedAt   time.Time `gorm:"index"`
}

type LoginLog struct {
	ID        uint   `gorm:"primaryKey"`
	Username  string `gorm:"size:64;not null"`
	IP        string `gorm:"size:64"`
	Success   bool
	CreatedAt time.Time
}
