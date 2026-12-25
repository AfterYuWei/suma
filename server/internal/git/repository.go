package git

import (
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strings"
)

const (
	RefBranch = "branch"
	RefTag    = "tag"
	RefCommit = "commit"
)

var (
	scpURL        = regexp.MustCompile(`^(?:([^@/:]+)@)?([^/:]+):(.+)$`)
	commitSHA     = regexp.MustCompile(`^[0-9a-fA-F]{40,64}$`)
	validGitRef   = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._/-]{0,254}$`)
	validSCPHost  = regexp.MustCompile(`^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$`)
	validSSHUser  = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`)
	validRepoPath = regexp.MustCompile(`^[A-Za-z0-9._~/-]+$`)
)

type Repository struct {
	CloneURL           string         `json:"clone_url"`
	RefType            string         `json:"ref_type"`
	Ref                string         `json:"ref"`
	CredentialID       *uint          `json:"-"`
	ConnectionID       *uint          `json:"-"`
	RemoteRepoID       string         `json:"remote_repo_id,omitempty"`
	RemoteRepoFullName string         `json:"remote_repo_full_name,omitempty"`
	Authentication     Authentication `json:"authentication"`
	ComposeFiles       []string       `json:"compose_files"`
	EnvironmentFile    string         `json:"environment_file"`
	EnvironmentFiles   []string       `json:"environment_files,omitempty"`
}

// EffectiveEnvironmentFiles returns the ordered environment file list, falling
// back to the legacy single EnvironmentFile field when EnvironmentFiles is unset.
func (r Repository) EffectiveEnvironmentFiles() []string {
	if len(r.EnvironmentFiles) > 0 {
		out := make([]string, 0, len(r.EnvironmentFiles))
		for _, item := range r.EnvironmentFiles {
			if trimmed := strings.TrimSpace(item); trimmed != "" {
				out = append(out, trimmed)
			}
		}
		return out
	}
	if trimmed := strings.TrimSpace(r.EnvironmentFile); trimmed != "" {
		return []string{trimmed}
	}
	return []string{}
}

// NormalizeEnvironmentFiles keeps EnvironmentFiles and legacy EnvironmentFile synchronized.
func (r *Repository) NormalizeEnvironmentFiles() {
	files := r.EffectiveEnvironmentFiles()
	r.EnvironmentFiles = files
	if len(files) > 0 {
		r.EnvironmentFile = files[0]
	} else {
		r.EnvironmentFile = ""
	}
}

const (
	CredentialSourceNone     = "none"
	CredentialSourceCenter   = "center"
	CredentialSourceProject  = "project"
	CredentialSourceProvider = "provider"
)

type Authentication struct {
	Source          string                   `json:"source"`
	CredentialID    *uint                    `json:"credential_id,omitempty"`
	ConnectionID    *uint                    `json:"connection_id,omitempty"`
	Credential      *CredentialInput         `json:"credential,omitempty"`
	Summary         *CredentialSummary       `json:"summary,omitempty"`
	ProviderSummary *ProviderConnectionBrief `json:"provider_summary,omitempty"`
	SaveToCenter    bool                     `json:"save_to_center,omitempty"`
}

type ProviderConnectionBrief struct {
	ID           uint   `json:"id"`
	ProviderType string `json:"provider_type"`
	Name         string `json:"name"`
	AccountLogin string `json:"account_login,omitempty"`
	BaseURL      string `json:"base_url,omitempty"`
	Status       string `json:"status"`
}

type CredentialSummary struct {
	Name        string `json:"name"`
	AuthType    string `json:"auth_type"`
	Username    string `json:"username,omitempty"`
	Fingerprint string `json:"fingerprint,omitempty"`
}

func ValidateRemote(repository Repository) error {
	return ValidateRemoteWithOptions(repository, false)
}

func ValidateRemoteWithOptions(repository Repository, allowHTTP bool) error {
	if len(repository.CloneURL) > 2048 {
		return errors.New("Git URL exceeds the 2048-byte limit")
	}
	if _, err := cloneHostWithOptions(repository.CloneURL, allowHTTP); err != nil {
		return err
	}
	if repository.RefType != RefBranch && repository.RefType != RefTag && repository.RefType != RefCommit {
		return errors.New("ref type must be branch, tag, or commit")
	}
	if repository.RefType == RefCommit {
		if !commitSHA.MatchString(repository.Ref) {
			return errors.New("commit ref must be a full commit SHA")
		}
	} else if !validNamedRef(repository.Ref) {
		return errors.New("invalid Git ref")
	}
	return nil
}

func ValidateRepository(repository Repository) error {
	return ValidateRepositoryWithOptions(repository, false)
}

func ValidateRepositoryWithOptions(repository Repository, allowHTTP bool) error {
	if err := ValidateRemoteWithOptions(repository, allowHTTP); err != nil {
		return err
	}
	if len(repository.ComposeFiles) == 0 || len(repository.ComposeFiles) > 16 {
		return errors.New("between 1 and 16 Compose files are required")
	}
	seen := make(map[string]struct{}, len(repository.ComposeFiles))
	for _, file := range repository.ComposeFiles {
		if err := validateRelativePath(file, false); err != nil {
			return fmt.Errorf("invalid Compose file %q: %w", file, err)
		}
		if _, exists := seen[file]; exists {
			return fmt.Errorf("Compose file %q is duplicated", file)
		}
		seen[file] = struct{}{}
	}
	envFiles := repository.EffectiveEnvironmentFiles()
	if len(envFiles) > 16 {
		return errors.New("at most 16 environment files are allowed")
	}
	seenEnv := make(map[string]struct{}, len(envFiles))
	for _, file := range envFiles {
		if err := validateRelativePath(file, false); err != nil {
			return fmt.Errorf("invalid environment file %q: %w", file, err)
		}
		if _, exists := seenEnv[file]; exists {
			return fmt.Errorf("environment file %q is duplicated", file)
		}
		seenEnv[file] = struct{}{}
	}
	return nil
}

func cloneHost(value string) (string, error) {
	return cloneHostWithOptions(value, false)
}

func cloneHostWithOptions(value string, allowHTTP bool) (string, error) {
	if strings.Contains(value, "::") || strings.HasPrefix(strings.ToLower(value), "ext:") {
		return "", errors.New("Git remote helpers are not allowed")
	}
	if strings.HasPrefix(value, "git@") || (!strings.Contains(value, "://") && scpURL.MatchString(value)) {
		match := scpURL.FindStringSubmatch(value)
		if len(match) != 4 || (match[1] != "" && !validSSHUser.MatchString(match[1])) || !validSCPHost.MatchString(match[2]) || !validRepositoryPath(match[3]) {
			return "", errors.New("invalid SSH clone URL")
		}
		return strings.ToLower(match[2]), nil
	}
	parsed, err := url.Parse(value)
	schemeAllowed := err == nil && (parsed.Scheme == "https" || parsed.Scheme == "ssh" || (allowHTTP && parsed.Scheme == "http"))
	if !schemeAllowed || parsed.Hostname() == "" || parsed.RawQuery != "" || parsed.Fragment != "" {
		if allowHTTP {
			return "", errors.New("clone URL must use HTTP, HTTPS, or SSH without embedded credentials")
		}
		return "", errors.New("clone URL must use HTTPS or SSH without embedded credentials")
	}
	if parsed.User != nil {
		_, hasPassword := parsed.User.Password()
		if parsed.Scheme != "ssh" || hasPassword || !validSSHUser.MatchString(parsed.User.Username()) {
			return "", errors.New("clone URL must not contain embedded credentials")
		}
	}
	if !validRepositoryPath(strings.TrimPrefix(parsed.EscapedPath(), "/")) {
		return "", errors.New("clone URL repository path is invalid")
	}
	return strings.ToLower(parsed.Hostname()), nil
}

func CloneTransport(value string) (string, error) {
	return CloneTransportWithOptions(value, false)
}

func CloneTransportWithOptions(value string, allowHTTP bool) (string, error) {
	if _, err := cloneHostWithOptions(value, allowHTTP); err != nil {
		return "", err
	}
	if strings.HasPrefix(value, "git@") || (!strings.Contains(value, "://") && scpURL.MatchString(value)) {
		return "ssh", nil
	}
	parsed, _ := url.Parse(value)
	return parsed.Scheme, nil
}

func validRepositoryPath(value string) bool {
	if value == "" || value == "/" || strings.HasPrefix(value, "/") || strings.HasPrefix(value, "-") || strings.Contains(value, "..") || !validRepoPath.MatchString(value) {
		return false
	}
	for _, part := range strings.Split(value, "/") {
		if part == "" || part == "." || part == ".." || strings.HasPrefix(part, "-") {
			return false
		}
	}
	return true
}

func validNamedRef(value string) bool {
	if !validGitRef.MatchString(value) || strings.Contains(value, "..") || strings.Contains(value, "@{") || strings.Contains(value, "//") || strings.HasSuffix(value, "/") || strings.HasSuffix(value, ".") {
		return false
	}
	for _, part := range strings.Split(value, "/") {
		if part == "" || strings.HasPrefix(part, ".") || strings.HasSuffix(part, ".lock") {
			return false
		}
	}
	return true
}

func validateRelativePath(value string, allowEmpty bool) error {
	if value == "" && allowEmpty {
		return nil
	}
	if value == "" || len(value) > 512 || strings.HasPrefix(value, "/") || strings.Contains(value, `\`) || !validRepoPath.MatchString(value) {
		return errors.New("path must be relative")
	}
	for _, part := range strings.Split(value, "/") {
		if part == "" || part == "." || part == ".." {
			return errors.New("path contains an invalid segment")
		}
	}
	return nil
}

func CanonicalRepository(value string) (string, error) {
	host, err := cloneHost(value)
	if err != nil {
		return "", err
	}
	path := repositoryPath(value)
	if path == "" {
		return "", errors.New("repository path is missing")
	}
	return strings.ToLower(host + "/" + strings.TrimSuffix(path, "/")), nil
}

func repositoryPath(value string) string {
	if match := scpURL.FindStringSubmatch(value); len(match) == 4 && !strings.Contains(value, "://") {
		return strings.TrimSuffix(strings.TrimPrefix(match[3], "/"), ".git")
	}
	parsed, err := url.Parse(value)
	if err != nil {
		return ""
	}
	return strings.TrimSuffix(strings.TrimPrefix(parsed.Path, "/"), ".git")
}

// ValidateCredentialTransport is shared by batch and node project settings.
func ValidateCredentialTransport(cloneURL, authType string) error {
	return ValidateCredentialTransportWithOptions(cloneURL, authType, false)
}

func ValidateCredentialTransportWithOptions(cloneURL, authType string, allowHTTP bool) error {
	transport, err := CloneTransportWithOptions(cloneURL, allowHTTP)
	if err != nil {
		return err
	}
	if transport == "ssh" && authType != AuthSSHKey && authType != AuthNone {
		return errors.New("SSH repositories require an SSH credential")
	}
	if (transport == "https" || transport == "http") && authType == AuthSSHKey {
		return errors.New("HTTP(S) repositories require an HTTP credential")
	}
	return nil
}
