package gitprovider

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"path"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/suma/suma/server/internal/database"
	gitrepo "github.com/suma/suma/server/internal/git"
)

const (
	ProviderGitHub = "github"
	ProviderGitLab = "gitlab"
	ProviderCNB    = "cnb"

	StatusConnected = "connected"
	StatusError     = "error"

	DefaultGitHubAPI  = "https://api.github.com"
	DefaultGitHubWeb  = "https://github.com"
	DefaultGitLabBase = "https://gitlab.com"
	DefaultCNBAPI     = "https://api.cnb.cool"
	DefaultCNBWeb     = "https://cnb.cool"

	flowGitHubManifest = "github_manifest"
	flowGitHubInstall  = "github_install"

	maxResponseBytes = 8 << 20
)

var (
	ErrNotFound          = errors.New("Git provider connection not found")
	ErrInUse             = errors.New("Git provider connection is used by delivery projects")
	ErrOriginNotSet      = errors.New("configure security.browser_origin in system settings before connecting GitHub")
	ErrStateInvalid      = errors.New("authorization session is invalid, expired, or already used")
	ErrHostMismatch      = errors.New("repository URL does not match the selected Git provider connection")
	ErrUnauthorizedNodes = errors.New("Git provider connection is not authorized for every target node")

	composeFilePattern = regexp.MustCompile(`^(docker-)?compose(\.[a-z0-9._-]+)?\.ya?ml$`)
	envFilePattern     = regexp.MustCompile(`^\.env(\.[a-z0-9._-]+)?$`)
	validOrgPattern    = regexp.MustCompile(`^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$`)
)

type HTTPClientFactory func(allowPrivate, allowHTTP bool, customCA string) (*http.Client, error)

type TokenConnectionInput struct {
	ProviderType      string   `json:"provider_type"`
	Name              string   `json:"name"`
	BaseURL           string   `json:"base_url"`
	Token             string   `json:"token"`
	AllowPrivate      bool     `json:"allow_private"`
	CustomCA          string   `json:"custom_ca"`
	AuthorizedNodeIDs []string `json:"authorized_node_ids,omitempty"`
}

type ConnectionUpdateInput struct {
	Name              string   `json:"name"`
	BaseURL           string   `json:"base_url,omitempty"`
	Token             string   `json:"token,omitempty"`
	AllowPrivate      *bool    `json:"allow_private,omitempty"`
	CustomCA          *string  `json:"custom_ca,omitempty"`
	AuthorizedNodeIDs []string `json:"authorized_node_ids"`
}

type ProviderNodeGrant struct {
	ConnectionID uint     `json:"connection_id"`
	NodeIDs      []string `json:"node_ids"`
}

type ManifestStartInput struct {
	Name              string   `json:"name"`
	TargetOrg         string   `json:"target_org"`
	AuthorizedNodeIDs []string `json:"authorized_node_ids,omitempty"`
}

type ManifestStartResult struct {
	ActionURL string `json:"action_url"`
	Manifest  string `json:"manifest"`
}

type InstallStartInput struct {
	Name              string   `json:"name"`
	AuthorizedNodeIDs []string `json:"authorized_node_ids,omitempty"`
}

type InstallStartResult struct {
	RedirectURL string `json:"redirect_url"`
}

type AccountInfo struct {
	ID    string
	Login string
	Type  string
}

type RemoteRepository struct {
	ID            string     `json:"id"`
	Name          string     `json:"name"`
	FullName      string     `json:"full_name"`
	Namespace     string     `json:"namespace"`
	CloneURL      string     `json:"clone_url"`
	WebURL        string     `json:"web_url,omitempty"`
	DefaultBranch string     `json:"default_branch"`
	Private       bool       `json:"private"`
	Archived      bool       `json:"archived"`
	Description   string     `json:"description,omitempty"`
	UpdatedAt     *time.Time `json:"updated_at,omitempty"`
}

type RepoQuery struct {
	Search    string
	Namespace string
	Page      int
	PerPage   int
	Refresh   bool
}

type RepoPage struct {
	Items   []RemoteRepository `json:"items"`
	Page    int                `json:"page"`
	PerPage int                `json:"per_page"`
	HasMore bool               `json:"has_more"`
	Total   int                `json:"total,omitempty"`
}

type RemoteRepoRef struct {
	RepoID   string
	FullName string
}

type RefList struct {
	DefaultBranch string   `json:"default_branch"`
	Branches      []string `json:"branches"`
	Tags          []string `json:"tags"`
}

type ComposeDiscovery struct {
	ComposeFiles     []string `json:"compose_files"`
	EnvironmentFiles []string `json:"environment_files"`
	Truncated        bool     `json:"truncated"`
}

type resolvedConnection struct {
	Row        database.GitProviderConnection
	App        *database.GitProviderApp
	Token      string
	PrivateKey string
	CustomCA   string
	AllowHTTP  bool
}

func normalizeBaseURL(providerType, raw string) (normalized string, allowHTTP bool, err error) {
	trimmed := strings.TrimSpace(raw)
	switch providerType {
	case ProviderGitHub:
		if trimmed == "" {
			return DefaultGitHubWeb, false, nil
		}
		if trimmed != DefaultGitHubWeb {
			return "", false, errors.New("GitHub connections must target https://github.com")
		}
		return DefaultGitHubWeb, false, nil
	case ProviderCNB:
		if trimmed == "" {
			return DefaultCNBAPI, false, nil
		}
		parsed, parseErr := url.Parse(trimmed)
		if parseErr != nil || parsed.Scheme != "https" || !strings.EqualFold(parsed.Hostname(), "api.cnb.cool") || parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" {
			return "", false, errors.New("CNB connections must use https://api.cnb.cool")
		}
		return DefaultCNBAPI, false, nil
	case ProviderGitLab:
		if trimmed == "" {
			return DefaultGitLabBase, false, nil
		}
		parsed, parseErr := url.Parse(trimmed)
		if parseErr != nil || (parsed.Scheme != "https" && parsed.Scheme != "http") || parsed.Hostname() == "" || parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" {
			return "", false, errors.New("GitLab URL must start with http:// or https:// without credentials or query parameters")
		}
		if strings.EqualFold(parsed.Hostname(), "gitlab.com") && parsed.Scheme != "https" {
			return "", false, errors.New("gitlab.com requires https://")
		}
		cleanPath := strings.TrimRight(parsed.Path, "/")
		base := strings.ToLower(parsed.Scheme) + "://" + strings.ToLower(parsed.Host) + cleanPath
		return base, strings.EqualFold(parsed.Scheme, "http"), nil
	default:
		return "", false, fmt.Errorf("unsupported Git provider type %q", providerType)
	}
}

// ValidateCloneURLForConnection enforces that a provider-backed project cannot
// send provider credentials to a different host or unexpected scheme.
func ValidateCloneURLForConnection(conn database.GitProviderConnection, cloneURL string) (bool, error) {
	parsedClone, err := url.Parse(strings.TrimSpace(cloneURL))
	if err != nil || parsedClone.Hostname() == "" || parsedClone.User != nil || parsedClone.RawQuery != "" || parsedClone.Fragment != "" {
		return false, errors.New("provider repository must use an HTTP(S) clone URL without embedded credentials")
	}
	cloneScheme := strings.ToLower(parsedClone.Scheme)
	switch conn.ProviderType {
	case ProviderGitHub:
		if cloneScheme != "https" || !strings.EqualFold(parsedClone.Hostname(), "github.com") {
			return false, ErrHostMismatch
		}
		return false, nil
	case ProviderCNB:
		if cloneScheme != "https" || !strings.EqualFold(parsedClone.Hostname(), "cnb.cool") {
			return false, ErrHostMismatch
		}
		return false, nil
	case ProviderGitLab:
		parsedBase, baseErr := url.Parse(strings.TrimSpace(conn.BaseURL))
		if baseErr != nil || parsedBase.Hostname() == "" {
			return false, errors.New("GitLab connection has an invalid base URL")
		}
		baseScheme := strings.ToLower(parsedBase.Scheme)
		if cloneScheme != baseScheme {
			return false, ErrHostMismatch
		}
		if !strings.EqualFold(parsedClone.Hostname(), parsedBase.Hostname()) {
			return false, ErrHostMismatch
		}
		if effectivePort(parsedClone) != effectivePort(parsedBase) {
			return false, ErrHostMismatch
		}
		return baseScheme == "http", nil
	default:
		return false, fmt.Errorf("unsupported Git provider type %q", conn.ProviderType)
	}
}

func effectivePort(u *url.URL) string {
	if p := u.Port(); p != "" {
		return p
	}
	if strings.EqualFold(u.Scheme, "https") {
		return "443"
	}
	if strings.EqualFold(u.Scheme, "http") {
		return "80"
	}
	return ""
}

func fingerprintSecret(value string) string {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return ""
	}
	sum := sha256.Sum256([]byte(trimmed))
	return hex.EncodeToString(sum[:8])
}

func hashState(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

func readBoundedBody(r io.Reader) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(r, maxResponseBytes+1))
	if err != nil {
		return nil, err
	}
	if len(data) > maxResponseBytes {
		return nil, errors.New("provider response exceeds size limit")
	}
	return data, nil
}

func classifyDiscoveredPaths(paths []string, truncated bool) ComposeDiscovery {
	composeSet := make(map[string]struct{})
	envSet := make(map[string]struct{})
	for _, raw := range paths {
		clean := strings.TrimPrefix(path.Clean("/"+strings.TrimSpace(raw)), "/")
		if clean == "" || clean == "." || strings.Contains(clean, "..") {
			continue
		}
		depth := strings.Count(clean, "/")
		if depth > 3 {
			continue
		}
		base := strings.ToLower(path.Base(clean))
		if composeFilePattern.MatchString(base) {
			composeSet[clean] = struct{}{}
		} else if envFilePattern.MatchString(base) {
			envSet[clean] = struct{}{}
		}
	}
	composeFiles := make([]string, 0, len(composeSet))
	for item := range composeSet {
		composeFiles = append(composeFiles, item)
	}
	envFiles := make([]string, 0, len(envSet))
	for item := range envSet {
		envFiles = append(envFiles, item)
	}
	sortDiscoveredPaths(composeFiles)
	sortDiscoveredPaths(envFiles)
	return ComposeDiscovery{
		ComposeFiles:     composeFiles,
		EnvironmentFiles: envFiles,
		Truncated:        truncated,
	}
}

func sortDiscoveredPaths(items []string) {
	sort.Slice(items, func(i, j int) bool {
		di := strings.Count(items[i], "/")
		dj := strings.Count(items[j], "/")
		if di != dj {
			return di < dj
		}
		return items[i] < items[j]
	})
}

func briefFromConnection(row database.GitProviderConnection) *gitrepo.ProviderConnectionBrief {
	return &gitrepo.ProviderConnectionBrief{
		ID:           row.ID,
		ProviderType: row.ProviderType,
		Name:         row.Name,
		AccountLogin: row.ExternalAccountLogin,
		BaseURL:      row.BaseURL,
		Status:       row.Status,
	}
}
