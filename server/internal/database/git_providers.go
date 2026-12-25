package database

import "time"

type GitProviderApp struct {
	ID                   uint      `gorm:"primaryKey" json:"id"`
	ProviderType         string    `gorm:"size:32;not null" json:"provider_type"`
	Name                 string    `gorm:"size:128;not null" json:"name"`
	AppID                int64     `gorm:"not null" json:"app_id"`
	Slug                 string    `gorm:"size:128;not null;default:''" json:"slug"`
	HTMLURL              string    `gorm:"column:html_url;not null;default:''" json:"html_url"`
	OwnerLogin           string    `gorm:"size:128;not null;default:''" json:"owner_login"`
	OwnerType            string    `gorm:"size:32;not null;default:''" json:"owner_type"`
	PrivateKeyCiphertext []byte    `json:"-"`
	CreatedAt            time.Time `json:"created_at"`
	UpdatedAt            time.Time `json:"updated_at"`
}

type GitProviderConnection struct {
	ID                   uint       `gorm:"primaryKey" json:"id"`
	ProviderType         string     `gorm:"size:32;not null" json:"provider_type"`
	Name                 string     `gorm:"uniqueIndex;size:128;not null" json:"name"`
	AppRecordID          *uint      `json:"app_record_id,omitempty"`
	BaseURL              string     `gorm:"not null" json:"base_url"`
	AllowPrivate         bool       `gorm:"not null;default:false" json:"allow_private"`
	CustomCACiphertext   []byte     `json:"-"`
	InstallationID       *int64     `json:"installation_id,omitempty"`
	ExternalAccountID    string     `gorm:"size:128;not null;default:''" json:"external_account_id,omitempty"`
	ExternalAccountLogin string     `gorm:"size:128;not null;default:''" json:"external_account_login,omitempty"`
	ExternalAccountType  string     `gorm:"size:32;not null;default:''" json:"external_account_type,omitempty"`
	TokenCiphertext      []byte     `json:"-"`
	TokenFingerprint     string     `gorm:"size:64;not null;default:''" json:"token_fingerprint,omitempty"`
	Status               string     `gorm:"size:32;not null;default:connected" json:"status"`
	LastError            string     `gorm:"not null;default:''" json:"last_error,omitempty"`
	LastVerifiedAt       *time.Time `json:"last_verified_at,omitempty"`
	LastUsedAt           *time.Time `json:"last_used_at,omitempty"`
	CreatedAt            time.Time  `json:"created_at"`
	UpdatedAt            time.Time  `json:"updated_at"`
	AuthorizedNodeIDs    []string   `gorm:"-" json:"authorized_node_ids"`
	UsedBy               int64      `gorm:"-" json:"used_by"`
	AppSlug              string     `gorm:"-" json:"app_slug,omitempty"`
	AppHTMLURL           string     `gorm:"-" json:"app_html_url,omitempty"`
	HasCustomCA          bool       `gorm:"-" json:"has_custom_ca"`
}

type GitProviderConnectionNode struct {
	ConnectionID uint   `gorm:"primaryKey"`
	NodeID       string `gorm:"primaryKey;size:64"`
}

type GitProviderOAuthState struct {
	StateHash             string     `gorm:"primaryKey;size:64"`
	Flow                  string     `gorm:"size:32;not null"`
	UserID                uint       `gorm:"not null"`
	AppRecordID           *uint      `gorm:""`
	ConnectionName        string     `gorm:"size:128;not null;default:''"`
	TargetOrg             string     `gorm:"size:128;not null;default:''"`
	AuthorizedNodeIDsJSON string     `gorm:"column:authorized_node_ids_json;not null;default:'[]'"`
	ExpiresAt             time.Time  `gorm:"not null"`
	ConsumedAt            *time.Time `gorm:""`
	CreatedAt             time.Time  `gorm:"not null"`
}

func (GitProviderOAuthState) TableName() string { return "git_provider_oauth_states" }
