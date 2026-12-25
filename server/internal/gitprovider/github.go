package gitprovider

import (
	"bytes"
	"context"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	gitrepo "github.com/suma/suma/server/internal/git"
)

type cachedGitHubToken struct {
	token     string
	expiresAt time.Time
}

type githubAdapter struct {
	apiBase     string
	webBase     string
	httpFactory HTTPClientFactory
	now         func() time.Time

	tokenMu     sync.Mutex
	tokenLocks  map[uint]*sync.Mutex
	tokenCaches map[uint]cachedGitHubToken
}

func newGitHubAdapter(factory HTTPClientFactory) *githubAdapter {
	return &githubAdapter{
		apiBase:     DefaultGitHubAPI,
		webBase:     DefaultGitHubWeb,
		httpFactory: factory,
		now:         time.Now,
		tokenLocks:  make(map[uint]*sync.Mutex),
		tokenCaches: make(map[uint]cachedGitHubToken),
	}
}

func (g *githubAdapter) buildManifest(origin, appName string) (string, error) {
	trimmedOrigin := strings.TrimRight(strings.TrimSpace(origin), "/")
	if trimmedOrigin == "" {
		return "", ErrOriginNotSet
	}
	payload := map[string]any{
		"name":         appName,
		"url":          trimmedOrigin,
		"redirect_url": trimmedOrigin + "/api/v1/git-providers/github/manifest/callback",
		"setup_url":    trimmedOrigin + "/api/v1/git-providers/github/install/callback",
		"setup_on_update": true,
		"public":       false,
		"hook_attributes": map[string]any{
			"url":    trimmedOrigin + "/api/v1/webhooks/git/noop",
			"active": false,
		},
		"default_permissions": map[string]string{
			"contents": "read",
			"metadata": "read",
		},
		"default_events": []string{},
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}
	return string(raw), nil
}

func (g *githubAdapter) manifestActionURL(targetOrg, state string) string {
	base := strings.TrimRight(g.webBase, "/")
	if targetOrg != "" {
		return base + "/organizations/" + url.PathEscape(targetOrg) + "/settings/apps/new?state=" + url.QueryEscape(state)
	}
	return base + "/settings/apps/new?state=" + url.QueryEscape(state)
}

func (g *githubAdapter) installURL(slug, state string) string {
	return strings.TrimRight(g.webBase, "/") + "/apps/" + url.PathEscape(slug) + "/installations/new?state=" + url.QueryEscape(state)
}

type githubManifestConversion struct {
	ID      int64  `json:"id"`
	Slug    string `json:"slug"`
	Name    string `json:"name"`
	HTMLURL string `json:"html_url"`
	PEM     string `json:"pem"`
	Owner   struct {
		Login string `json:"login"`
		Type  string `json:"type"`
	} `json:"owner"`
}

func (g *githubAdapter) convertManifest(ctx context.Context, code string) (githubManifestConversion, error) {
	client, err := g.httpFactory(false, false, "")
	if err != nil {
		return githubManifestConversion{}, err
	}
	endpoint := strings.TrimRight(g.apiBase, "/") + "/app-manifests/" + url.PathEscape(code) + "/conversions"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, nil)
	if err != nil {
		return githubManifestConversion{}, err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	resp, err := client.Do(req)
	if err != nil {
		return githubManifestConversion{}, fmt.Errorf("contact GitHub manifest conversion API: %w", err)
	}
	defer resp.Body.Close()
	body, err := readBoundedBody(resp.Body)
	if err != nil {
		return githubManifestConversion{}, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return githubManifestConversion{}, fmt.Errorf("GitHub manifest conversion failed (%d): %s", resp.StatusCode, githubErrorMessage(body))
	}
	var out githubManifestConversion
	if err := json.Unmarshal(body, &out); err != nil {
		return githubManifestConversion{}, errors.New("unable to parse GitHub manifest conversion response")
	}
	if out.ID <= 0 || strings.TrimSpace(out.PEM) == "" {
		return githubManifestConversion{}, errors.New("GitHub manifest conversion returned incomplete app credentials")
	}
	return out, nil
}

func (g *githubAdapter) getInstallation(ctx context.Context, appID int64, privateKeyPEM string, installationID int64) (AccountInfo, error) {
	jwtToken, err := signGitHubAppJWT(appID, privateKeyPEM, g.now())
	if err != nil {
		return AccountInfo{}, err
	}
	endpoint := fmt.Sprintf("%s/app/installations/%d", strings.TrimRight(g.apiBase, "/"), installationID)
	body, status, err := g.doRequest(ctx, http.MethodGet, endpoint, "Bearer "+jwtToken, nil)
	if err != nil {
		return AccountInfo{}, err
	}
	if status < 200 || status >= 300 {
		return AccountInfo{}, fmt.Errorf("GitHub installation lookup failed (%d): %s", status, githubErrorMessage(body))
	}
	var payload struct {
		ID      int64 `json:"id"`
		Account struct {
			ID    int64  `json:"id"`
			Login string `json:"login"`
			Type  string `json:"type"`
		} `json:"account"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return AccountInfo{}, errors.New("unable to parse GitHub installation response")
	}
	return AccountInfo{
		ID:    strconv.FormatInt(payload.Account.ID, 10),
		Login: payload.Account.Login,
		Type:  strings.ToLower(payload.Account.Type),
	}, nil
}

func (g *githubAdapter) invalidateToken(connectionID uint) {
	g.tokenMu.Lock()
	delete(g.tokenCaches, connectionID)
	g.tokenMu.Unlock()
}

func (g *githubAdapter) installationToken(ctx context.Context, conn resolvedConnection) (string, error) {
	if conn.App == nil || conn.Row.InstallationID == nil || *conn.Row.InstallationID <= 0 {
		return "", errors.New("GitHub App installation is incomplete; reconnect GitHub in Authentication Center")
	}
	g.tokenMu.Lock()
	if cached, ok := g.tokenCaches[conn.Row.ID]; ok && g.now().Add(5*time.Minute).Before(cached.expiresAt) {
		g.tokenMu.Unlock()
		return cached.token, nil
	}
	lock, ok := g.tokenLocks[conn.Row.ID]
	if !ok {
		lock = &sync.Mutex{}
		g.tokenLocks[conn.Row.ID] = lock
	}
	g.tokenMu.Unlock()

	lock.Lock()
	defer lock.Unlock()

	g.tokenMu.Lock()
	if cached, ok := g.tokenCaches[conn.Row.ID]; ok && g.now().Add(5*time.Minute).Before(cached.expiresAt) {
		g.tokenMu.Unlock()
		return cached.token, nil
	}
	g.tokenMu.Unlock()

	jwtToken, err := signGitHubAppJWT(conn.App.AppID, conn.PrivateKey, g.now())
	if err != nil {
		return "", err
	}
	endpoint := fmt.Sprintf("%s/app/installations/%d/access_tokens", strings.TrimRight(g.apiBase, "/"), *conn.Row.InstallationID)
	body, status, err := g.doRequest(ctx, http.MethodPost, endpoint, "Bearer "+jwtToken, []byte("{}"))
	if err != nil {
		return "", err
	}
	if status == http.StatusNotFound || status == http.StatusUnauthorized || status == http.StatusForbidden {
		return "", fmt.Errorf("GitHub App installation access denied (%d); verify repository permissions on GitHub", status)
	}
	if status < 200 || status >= 300 {
		return "", fmt.Errorf("GitHub installation token request failed (%d): %s", status, githubErrorMessage(body))
	}
	var payload struct {
		Token     string    `json:"token"`
		ExpiresAt time.Time `json:"expires_at"`
	}
	if err := json.Unmarshal(body, &payload); err != nil || strings.TrimSpace(payload.Token) == "" {
		return "", errors.New("invalid GitHub installation token response")
	}
	expiresAt := payload.ExpiresAt
	if expiresAt.IsZero() {
		expiresAt = g.now().Add(55 * time.Minute)
	}
	g.tokenMu.Lock()
	g.tokenCaches[conn.Row.ID] = cachedGitHubToken{token: payload.Token, expiresAt: expiresAt}
	g.tokenMu.Unlock()
	return payload.Token, nil
}

func (g *githubAdapter) Verify(ctx context.Context, conn resolvedConnection) (AccountInfo, error) {
	if conn.App == nil || conn.Row.InstallationID == nil || *conn.Row.InstallationID <= 0 {
		return AccountInfo{}, errors.New("GitHub App installation is missing")
	}
	info, err := g.getInstallation(ctx, conn.App.AppID, conn.PrivateKey, *conn.Row.InstallationID)
	if err != nil {
		return AccountInfo{}, err
	}
	g.invalidateToken(conn.Row.ID)
	if _, err := g.installationToken(ctx, conn); err != nil {
		return AccountInfo{}, err
	}
	return info, nil
}

func (g *githubAdapter) ListRepositories(ctx context.Context, conn resolvedConnection, query RepoQuery) (RepoPage, error) {
	token, err := g.installationToken(ctx, conn)
	if err != nil {
		return RepoPage{}, err
	}
	perPage := query.PerPage
	if perPage <= 0 || perPage > 100 {
		perPage = 30
	}
	page := query.Page
	if page <= 0 {
		page = 1
	}
	search := strings.ToLower(strings.TrimSpace(query.Search))
	namespace := strings.ToLower(strings.TrimSpace(query.Namespace))

	var collected []RemoteRepository
	totalCount := 0
	maxPages := 10
	for p := 1; p <= maxPages; p++ {
		endpoint := fmt.Sprintf("%s/installation/repositories?per_page=100&page=%d", strings.TrimRight(g.apiBase, "/"), p)
		body, status, err := g.doRequest(ctx, http.MethodGet, endpoint, "Bearer "+token, nil)
		if err != nil {
			return RepoPage{}, err
		}
		if status < 200 || status >= 300 {
			return RepoPage{}, fmt.Errorf("GitHub list repositories failed (%d): %s", status, githubErrorMessage(body))
		}
		var payload struct {
			TotalCount   int `json:"total_count"`
			Repositories []struct {
				ID            int64      `json:"id"`
				Name          string     `json:"name"`
				FullName      string     `json:"full_name"`
				CloneURL      string     `json:"clone_url"`
				HTMLURL       string     `json:"html_url"`
				DefaultBranch string     `json:"default_branch"`
				Private       bool       `json:"private"`
				Archived      bool       `json:"archived"`
				Description   string     `json:"description"`
				PushedAt      *time.Time `json:"pushed_at"`
				UpdatedAt     *time.Time `json:"updated_at"`
				Owner         struct {
					Login string `json:"login"`
				} `json:"owner"`
			} `json:"repositories"`
		}
		if err := json.Unmarshal(body, &payload); err != nil {
			return RepoPage{}, errors.New("unable to parse GitHub repositories response")
		}
		totalCount = payload.TotalCount
		for _, item := range payload.Repositories {
			ns := item.Owner.Login
			if ns == "" && strings.Contains(item.FullName, "/") {
				ns = strings.SplitN(item.FullName, "/", 2)[0]
			}
			if namespace != "" && !strings.EqualFold(ns, namespace) {
				continue
			}
			if search != "" && !strings.Contains(strings.ToLower(item.FullName+" "+item.Description), search) {
				continue
			}
			updated := item.PushedAt
			if updated == nil {
				updated = item.UpdatedAt
			}
			collected = append(collected, RemoteRepository{
				ID:            strconv.FormatInt(item.ID, 10),
				Name:          item.Name,
				FullName:      item.FullName,
				Namespace:     ns,
				CloneURL:      item.CloneURL,
				WebURL:        item.HTMLURL,
				DefaultBranch: item.DefaultBranch,
				Private:       item.Private,
				Archived:      item.Archived,
				Description:   item.Description,
				UpdatedAt:     updated,
			})
		}
		if len(payload.Repositories) < 100 || (totalCount > 0 && p*100 >= totalCount) {
			break
		}
	}
	start := (page - 1) * perPage
	if start >= len(collected) {
		return RepoPage{Items: []RemoteRepository{}, Page: page, PerPage: perPage, HasMore: false, Total: len(collected)}, nil
	}
	end := start + perPage
	hasMore := end < len(collected)
	if end > len(collected) {
		end = len(collected)
	}
	return RepoPage{
		Items:   collected[start:end],
		Page:    page,
		PerPage: perPage,
		HasMore: hasMore,
		Total:   len(collected),
	}, nil
}

func (g *githubAdapter) ListRefs(ctx context.Context, conn resolvedConnection, repo RemoteRepoRef) (RefList, error) {
	owner, name, err := splitGitHubFullName(repo.FullName)
	if err != nil {
		return RefList{}, err
	}
	token, err := g.installationToken(ctx, conn)
	if err != nil {
		return RefList{}, err
	}
	base := fmt.Sprintf("%s/repos/%s/%s", strings.TrimRight(g.apiBase, "/"), url.PathEscape(owner), url.PathEscape(name))
	result := RefList{Branches: []string{}, Tags: []string{}, Commits: []RemoteCommit{}}

	if repoBody, status, err := g.doRequest(ctx, http.MethodGet, base, "Bearer "+token, nil); err == nil && status >= 200 && status < 300 {
		var meta struct {
			DefaultBranch string `json:"default_branch"`
		}
		if json.Unmarshal(repoBody, &meta) == nil {
			result.DefaultBranch = meta.DefaultBranch
		}
	}

	branchBody, status, err := g.doRequest(ctx, http.MethodGet, base+"/branches?per_page=100", "Bearer "+token, nil)
	if err != nil {
		return RefList{}, err
	}
	if status < 200 || status >= 300 {
		return RefList{}, fmt.Errorf("GitHub list branches failed (%d): %s", status, githubErrorMessage(branchBody))
	}
	var branches []struct {
		Name string `json:"name"`
	}
	if err := json.Unmarshal(branchBody, &branches); err != nil {
		return RefList{}, errors.New("unable to parse GitHub branches response")
	}
	for _, b := range branches {
		if b.Name != "" {
			result.Branches = append(result.Branches, b.Name)
		}
	}

	tagBody, tagStatus, tagErr := g.doRequest(ctx, http.MethodGet, base+"/tags?per_page=100", "Bearer "+token, nil)
	if tagErr == nil && tagStatus >= 200 && tagStatus < 300 {
		var tags []struct {
			Name string `json:"name"`
		}
		if json.Unmarshal(tagBody, &tags) == nil {
			for _, t := range tags {
				if t.Name != "" {
					result.Tags = append(result.Tags, t.Name)
				}
			}
		}
	}
	if result.DefaultBranch == "" && len(result.Branches) > 0 {
		result.DefaultBranch = result.Branches[0]
	}

	commitBody, commitStatus, commitErr := g.doRequest(ctx, http.MethodGet, base+"/commits?per_page=30", "Bearer "+token, nil)
	if commitErr == nil && commitStatus >= 200 && commitStatus < 300 {
		var commits []struct {
			SHA    string `json:"sha"`
			Commit struct {
				Message string `json:"message"`
				Author  struct {
					Name string     `json:"name"`
					Date *time.Time `json:"date"`
				} `json:"author"`
			} `json:"commit"`
		}
		if json.Unmarshal(commitBody, &commits) == nil {
			for _, item := range commits {
				if commit, ok := makeRemoteCommit(item.SHA, item.Commit.Message, item.Commit.Author.Name, item.Commit.Author.Date); ok {
					result.Commits = append(result.Commits, commit)
				}
			}
		}
	}
	return result, nil
}

func (g *githubAdapter) DetectComposeFiles(ctx context.Context, conn resolvedConnection, repo RemoteRepoRef, ref string) (ComposeDiscovery, error) {
	owner, name, err := splitGitHubFullName(repo.FullName)
	if err != nil {
		return ComposeDiscovery{}, err
	}
	token, err := g.installationToken(ctx, conn)
	if err != nil {
		return ComposeDiscovery{}, err
	}
	if strings.TrimSpace(ref) == "" {
		ref = "HEAD"
	}
	endpoint := fmt.Sprintf("%s/repos/%s/%s/git/trees/%s?recursive=1", strings.TrimRight(g.apiBase, "/"), url.PathEscape(owner), url.PathEscape(name), url.PathEscape(ref))
	body, status, err := g.doRequest(ctx, http.MethodGet, endpoint, "Bearer "+token, nil)
	if err != nil {
		return ComposeDiscovery{}, err
	}
	if status == http.StatusNotFound || status == http.StatusConflict {
		return ComposeDiscovery{ComposeFiles: []string{}, EnvironmentFiles: []string{}}, nil
	}
	if status < 200 || status >= 300 {
		return ComposeDiscovery{}, fmt.Errorf("GitHub tree scan failed (%d): %s", status, githubErrorMessage(body))
	}
	var payload struct {
		Truncated bool `json:"truncated"`
		Tree      []struct {
			Path string `json:"path"`
			Type string `json:"type"`
		} `json:"tree"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return ComposeDiscovery{}, errors.New("unable to parse GitHub tree response")
	}
	var paths []string
	for _, entry := range payload.Tree {
		if entry.Type == "blob" && entry.Path != "" {
			paths = append(paths, entry.Path)
		}
	}
	return classifyDiscoveredPaths(paths, payload.Truncated), nil
}

func (g *githubAdapter) ReadFile(ctx context.Context, conn resolvedConnection, repo RemoteRepoRef, ref, filePath string) (RemoteFileContent, error) {
	owner, name, err := splitGitHubFullName(repo.FullName)
	if err != nil {
		return RemoteFileContent{}, err
	}
	cleanPath, err := normalizeRepoFilePath(filePath)
	if err != nil {
		return RemoteFileContent{}, err
	}
	token, err := g.installationToken(ctx, conn)
	if err != nil {
		return RemoteFileContent{}, err
	}
	parts := strings.Split(cleanPath, "/")
	escaped := make([]string, 0, len(parts))
	for _, part := range parts {
		escaped = append(escaped, url.PathEscape(part))
	}
	endpoint := fmt.Sprintf("%s/repos/%s/%s/contents/%s", strings.TrimRight(g.apiBase, "/"), url.PathEscape(owner), url.PathEscape(name), strings.Join(escaped, "/"))
	if trimmedRef := strings.TrimSpace(ref); trimmedRef != "" {
		endpoint += "?ref=" + url.QueryEscape(trimmedRef)
	}
	body, status, err := g.doRequest(ctx, http.MethodGet, endpoint, "Bearer "+token, nil)
	if err != nil {
		return RemoteFileContent{}, err
	}
	if status == http.StatusNotFound {
		return RemoteFileContent{}, ErrFileNotFound
	}
	if status < 200 || status >= 300 {
		return RemoteFileContent{}, fmt.Errorf("GitHub file preview failed (%d): %s", status, githubErrorMessage(body))
	}
	var payload struct {
		Type     string `json:"type"`
		Encoding string `json:"encoding"`
		Content  string `json:"content"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return RemoteFileContent{}, errors.New("unable to parse GitHub file response")
	}
	if payload.Type != "" && payload.Type != "file" {
		return RemoteFileContent{}, errors.New("selected path is not a file")
	}
	raw := []byte(payload.Content)
	if strings.EqualFold(payload.Encoding, "base64") {
		cleaned := strings.NewReplacer("\n", "", "\r", "").Replace(payload.Content)
		decoded, decodeErr := base64.StdEncoding.DecodeString(cleaned)
		if decodeErr != nil {
			return RemoteFileContent{}, errors.New("unable to decode GitHub file content")
		}
		raw = decoded
	}
	text, truncated := truncatePreviewContent(raw)
	return RemoteFileContent{
		Path:      cleanPath,
		Ref:       strings.TrimSpace(ref),
		Content:   text,
		Truncated: truncated,
	}, nil
}

func (g *githubAdapter) CloneCredential(ctx context.Context, conn resolvedConnection) (gitrepo.CredentialMaterial, error) {
	token, err := g.installationToken(ctx, conn)
	if err != nil {
		return gitrepo.CredentialMaterial{}, err
	}
	return gitrepo.CredentialMaterial{
		AuthType:  gitrepo.AuthHTTPToken,
		Username:  "x-access-token",
		Secret:    token,
		AllowHTTP: false,
	}, nil
}

func (g *githubAdapter) doRequest(ctx context.Context, method, endpoint, authorization string, body []byte) ([]byte, int, error) {
	client, err := g.httpFactory(false, false, "")
	if err != nil {
		return nil, 0, err
	}
	var reader *bytes.Reader
	if body != nil {
		reader = bytes.NewReader(body)
	}
	var req *http.Request
	if reader != nil {
		req, err = http.NewRequestWithContext(ctx, method, endpoint, reader)
	} else {
		req, err = http.NewRequestWithContext(ctx, method, endpoint, nil)
	}
	if err != nil {
		return nil, 0, err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	if authorization != "" {
		req.Header.Set("Authorization", authorization)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer resp.Body.Close()
	raw, err := readBoundedBody(resp.Body)
	return raw, resp.StatusCode, err
}

func signGitHubAppJWT(appID int64, pemKey string, now time.Time) (string, error) {
	block, _ := pem.Decode([]byte(strings.TrimSpace(pemKey)))
	if block == nil {
		return "", errors.New("invalid GitHub App private key PEM")
	}
	var key *rsa.PrivateKey
	if parsed, err := x509.ParsePKCS1PrivateKey(block.Bytes); err == nil {
		key = parsed
	} else if parsed8, err8 := x509.ParsePKCS8PrivateKey(block.Bytes); err8 == nil {
		rsaKey, ok := parsed8.(*rsa.PrivateKey)
		if !ok {
			return "", errors.New("GitHub App private key must be RSA")
		}
		key = rsaKey
	} else {
		return "", errors.New("unable to parse GitHub App RSA private key")
	}
	header, _ := json.Marshal(map[string]string{"alg": "RS256", "typ": "JWT"})
	claims, _ := json.Marshal(map[string]any{
		"iat": now.Add(-60 * time.Second).Unix(),
		"exp": now.Add(9 * time.Minute).Unix(),
		"iss": strconv.FormatInt(appID, 10),
	})
	signingInput := base64.RawURLEncoding.EncodeToString(header) + "." + base64.RawURLEncoding.EncodeToString(claims)
	digest := sha256.Sum256([]byte(signingInput))
	signature, err := rsa.SignPKCS1v15(rand.Reader, key, crypto.SHA256, digest[:])
	if err != nil {
		return "", fmt.Errorf("sign GitHub App JWT: %w", err)
	}
	return signingInput + "." + base64.RawURLEncoding.EncodeToString(signature), nil
}

func splitGitHubFullName(fullName string) (string, string, error) {
	parts := strings.Split(strings.Trim(strings.TrimSpace(fullName), "/"), "/")
	if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
		return "", "", errors.New("GitHub repository full name must be owner/repo")
	}
	return parts[0], parts[1], nil
}

func githubErrorMessage(body []byte) string {
	var payload struct {
		Message string `json:"message"`
	}
	if json.Unmarshal(body, &payload) == nil && strings.TrimSpace(payload.Message) != "" {
		return strings.TrimSpace(payload.Message)
	}
	return "request failed"
}
