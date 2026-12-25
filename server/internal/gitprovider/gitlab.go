package gitprovider

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	gitrepo "github.com/suma/suma/server/internal/git"
)

type gitlabAdapter struct {
	httpFactory HTTPClientFactory
}

func newGitLabAdapter(factory HTTPClientFactory) *gitlabAdapter {
	return &gitlabAdapter{httpFactory: factory}
}

func (g *gitlabAdapter) Verify(ctx context.Context, conn resolvedConnection) (AccountInfo, error) {
	body, status, err := g.doRequest(ctx, conn, "/api/v4/user")
	if err != nil {
		return AccountInfo{}, err
	}
	if status >= 200 && status < 300 {
		var user struct {
			ID       int64  `json:"id"`
			Username string `json:"username"`
			Name     string `json:"name"`
		}
		if err := json.Unmarshal(body, &user); err == nil && user.Username != "" {
			return AccountInfo{
				ID:    strconv.FormatInt(user.ID, 10),
				Login: user.Username,
				Type:  "user",
			}, nil
		}
	}
	if status == http.StatusUnauthorized {
		return AccountInfo{}, errors.New("GitLab rejected the access token (401)")
	}
	// Group/Project access tokens may not have /user access; fall back to token introspection.
	selfBody, selfStatus, selfErr := g.doRequest(ctx, conn, "/api/v4/personal_access_tokens/self")
	if selfErr == nil && selfStatus >= 200 && selfStatus < 300 {
		var self struct {
			ID     int64  `json:"id"`
			Name   string `json:"name"`
			Active bool   `json:"active"`
		}
		if json.Unmarshal(selfBody, &self) == nil && self.ID > 0 {
			if !self.Active {
				return AccountInfo{}, errors.New("GitLab access token is inactive or revoked")
			}
			return AccountInfo{
				ID:    strconv.FormatInt(self.ID, 10),
				Login: self.Name,
				Type:  "token",
			}, nil
		}
	}
	// Final fallback: verify membership project listing succeeds with read_api.
	projBody, projStatus, projErr := g.doRequest(ctx, conn, "/api/v4/projects?membership=true&simple=true&per_page=1")
	if projErr == nil && projStatus >= 200 && projStatus < 300 {
		return AccountInfo{Login: "gitlab-token", Type: "token"}, nil
	}
	if projErr != nil {
		return AccountInfo{}, projErr
	}
	return AccountInfo{}, fmt.Errorf("GitLab verification failed (%d): %s", projStatus, gitlabErrorMessage(projBody))
}

func (g *gitlabAdapter) ListRepositories(ctx context.Context, conn resolvedConnection, query RepoQuery) (RepoPage, error) {
	perPage := query.PerPage
	if perPage <= 0 || perPage > 100 {
		perPage = 30
	}
	page := query.Page
	if page <= 0 {
		page = 1
	}
	params := url.Values{}
	params.Set("membership", "true")
	params.Set("simple", "true")
	params.Set("order_by", "last_activity_at")
	params.Set("sort", "desc")
	params.Set("page", strconv.Itoa(page))
	params.Set("per_page", strconv.Itoa(perPage))
	if q := strings.TrimSpace(query.Search); q != "" {
		params.Set("search", q)
	}
	body, status, headers, err := g.doRequestWithHeaders(ctx, conn, "/api/v4/projects?"+params.Encode())
	if err != nil {
		return RepoPage{}, err
	}
	if status < 200 || status >= 300 {
		return RepoPage{}, fmt.Errorf("GitLab list projects failed (%d): %s", status, gitlabErrorMessage(body))
	}
	var rows []struct {
		ID                int64      `json:"id"`
		Name              string     `json:"name"`
		PathWithNamespace string     `json:"path_with_namespace"`
		HTTPURLToRepo     string     `json:"http_url_to_repo"`
		WebURL            string     `json:"web_url"`
		DefaultBranch     string     `json:"default_branch"`
		Visibility        string     `json:"visibility"`
		Archived          bool       `json:"archived"`
		Description       string     `json:"description"`
		LastActivityAt    *time.Time `json:"last_activity_at"`
		Namespace         struct {
			FullPath string `json:"full_path"`
		} `json:"namespace"`
	}
	if err := json.Unmarshal(body, &rows); err != nil {
		return RepoPage{}, errors.New("unable to parse GitLab projects response")
	}
	namespaceFilter := strings.ToLower(strings.TrimSpace(query.Namespace))
	items := make([]RemoteRepository, 0, len(rows))
	for _, row := range rows {
		ns := row.Namespace.FullPath
		if ns == "" && strings.Contains(row.PathWithNamespace, "/") {
			idx := strings.LastIndex(row.PathWithNamespace, "/")
			ns = row.PathWithNamespace[:idx]
		}
		if namespaceFilter != "" && !strings.EqualFold(ns, namespaceFilter) {
			continue
		}
		cloneURL := normalizeGitLabCloneURL(conn.Row.BaseURL, row.HTTPURLToRepo, row.PathWithNamespace)
		items = append(items, RemoteRepository{
			ID:            strconv.FormatInt(row.ID, 10),
			Name:          row.Name,
			FullName:      row.PathWithNamespace,
			Namespace:     ns,
			CloneURL:      cloneURL,
			WebURL:        row.WebURL,
			DefaultBranch: row.DefaultBranch,
			Private:       row.Visibility != "public",
			Archived:      row.Archived,
			Description:   row.Description,
			UpdatedAt:     row.LastActivityAt,
		})
	}
	hasMore := strings.TrimSpace(headers.Get("X-Next-Page")) != ""
	total, _ := strconv.Atoi(strings.TrimSpace(headers.Get("X-Total")))
	return RepoPage{
		Items:   items,
		Page:    page,
		PerPage: perPage,
		HasMore: hasMore,
		Total:   total,
	}, nil
}

func (g *gitlabAdapter) ListRefs(ctx context.Context, conn resolvedConnection, repo RemoteRepoRef) (RefList, error) {
	projectKey := gitlabProjectIdentifier(repo)
	if projectKey == "" {
		return RefList{}, errors.New("GitLab project ID or path is required")
	}
	result := RefList{Branches: []string{}, Tags: []string{}, Commits: []RemoteCommit{}}
	if metaBody, status, err := g.doRequest(ctx, conn, "/api/v4/projects/"+projectKey); err == nil && status >= 200 && status < 300 {
		var meta struct {
			DefaultBranch string `json:"default_branch"`
		}
		if json.Unmarshal(metaBody, &meta) == nil {
			result.DefaultBranch = meta.DefaultBranch
		}
	}

	branchBody, status, err := g.doRequest(ctx, conn, "/api/v4/projects/"+projectKey+"/repository/branches?per_page=100")
	if err != nil {
		return RefList{}, err
	}
	if status < 200 || status >= 300 {
		return RefList{}, fmt.Errorf("GitLab list branches failed (%d): %s", status, gitlabErrorMessage(branchBody))
	}
	var branches []struct {
		Name    string `json:"name"`
		Default bool   `json:"default"`
	}
	if err := json.Unmarshal(branchBody, &branches); err != nil {
		return RefList{}, errors.New("unable to parse GitLab branches response")
	}
	for _, b := range branches {
		if b.Name != "" {
			result.Branches = append(result.Branches, b.Name)
			if b.Default && result.DefaultBranch == "" {
				result.DefaultBranch = b.Name
			}
		}
	}

	tagBody, tagStatus, tagErr := g.doRequest(ctx, conn, "/api/v4/projects/"+projectKey+"/repository/tags?per_page=100")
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

	commitBody, commitStatus, commitErr := g.doRequest(ctx, conn, "/api/v4/projects/"+projectKey+"/repository/commits?per_page=30")
	if commitErr == nil && commitStatus >= 200 && commitStatus < 300 {
		var commits []struct {
			ID            string     `json:"id"`
			Title         string     `json:"title"`
			Message       string     `json:"message"`
			AuthorName    string     `json:"author_name"`
			AuthoredDate  *time.Time `json:"authored_date"`
			CommittedDate *time.Time `json:"committed_date"`
		}
		if json.Unmarshal(commitBody, &commits) == nil {
			for _, item := range commits {
				msg := item.Title
				if strings.TrimSpace(msg) == "" {
					msg = item.Message
				}
				ts := item.AuthoredDate
				if ts == nil {
					ts = item.CommittedDate
				}
				if commit, ok := makeRemoteCommit(item.ID, msg, item.AuthorName, ts); ok {
					result.Commits = append(result.Commits, commit)
				}
			}
		}
	}
	return result, nil
}

func (g *gitlabAdapter) DetectComposeFiles(ctx context.Context, conn resolvedConnection, repo RemoteRepoRef, ref string) (ComposeDiscovery, error) {
	projectKey := gitlabProjectIdentifier(repo)
	if projectKey == "" {
		return ComposeDiscovery{}, errors.New("GitLab project ID or path is required")
	}
	var paths []string
	truncated := false
	for page := 1; page <= 2; page++ {
		params := url.Values{}
		params.Set("recursive", "true")
		params.Set("per_page", "100")
		params.Set("page", strconv.Itoa(page))
		if strings.TrimSpace(ref) != "" {
			params.Set("ref", strings.TrimSpace(ref))
		}
		body, status, headers, err := g.doRequestWithHeaders(ctx, conn, "/api/v4/projects/"+projectKey+"/repository/tree?"+params.Encode())
		if err != nil {
			return ComposeDiscovery{}, err
		}
		if status == http.StatusNotFound {
			return ComposeDiscovery{ComposeFiles: []string{}, EnvironmentFiles: []string{}}, nil
		}
		if status < 200 || status >= 300 {
			return ComposeDiscovery{}, fmt.Errorf("GitLab repository tree scan failed (%d): %s", status, gitlabErrorMessage(body))
		}
		var entries []struct {
			Path string `json:"path"`
			Type string `json:"type"`
		}
		if err := json.Unmarshal(body, &entries); err != nil {
			return ComposeDiscovery{}, errors.New("unable to parse GitLab tree response")
		}
		for _, entry := range entries {
			if entry.Type == "blob" && entry.Path != "" {
				paths = append(paths, entry.Path)
			}
		}
		nextPage := strings.TrimSpace(headers.Get("X-Next-Page"))
		if nextPage == "" || len(entries) < 100 {
			break
		}
		if page == 2 {
			truncated = true
		}
	}
	return classifyDiscoveredPaths(paths, truncated), nil
}

func (g *gitlabAdapter) ReadFile(ctx context.Context, conn resolvedConnection, repo RemoteRepoRef, ref, filePath string) (RemoteFileContent, error) {
	projectKey := gitlabProjectIdentifier(repo)
	if projectKey == "" {
		return RemoteFileContent{}, errors.New("GitLab project ID or path is required")
	}
	cleanPath, err := normalizeRepoFilePath(filePath)
	if err != nil {
		return RemoteFileContent{}, err
	}
	targetRef := strings.TrimSpace(ref)
	if targetRef == "" {
		targetRef = "HEAD"
	}
	apiPath := "/api/v4/projects/" + projectKey + "/repository/files/" + url.PathEscape(cleanPath) + "/raw?ref=" + url.QueryEscape(targetRef)
	body, status, err := g.doRequest(ctx, conn, apiPath)
	if err != nil {
		return RemoteFileContent{}, err
	}
	if status == http.StatusNotFound {
		return RemoteFileContent{}, ErrFileNotFound
	}
	if status < 200 || status >= 300 {
		return RemoteFileContent{}, fmt.Errorf("GitLab file preview failed (%d): %s", status, gitlabErrorMessage(body))
	}
	text, truncated := truncatePreviewContent(body)
	return RemoteFileContent{
		Path:      cleanPath,
		Ref:       strings.TrimSpace(ref),
		Content:   text,
		Truncated: truncated,
	}, nil
}

func (g *gitlabAdapter) CloneCredential(_ context.Context, conn resolvedConnection) (gitrepo.CredentialMaterial, error) {
	if strings.TrimSpace(conn.Token) == "" {
		return gitrepo.CredentialMaterial{}, errors.New("GitLab access token is missing")
	}
	return gitrepo.CredentialMaterial{
		AuthType:  gitrepo.AuthHTTPToken,
		Username:  "oauth2",
		Secret:    conn.Token,
		CustomCA:  conn.CustomCA,
		AllowHTTP: conn.AllowHTTP,
	}, nil
}

func (g *gitlabAdapter) doRequest(ctx context.Context, conn resolvedConnection, apiPath string) ([]byte, int, error) {
	body, status, _, err := g.doRequestWithHeaders(ctx, conn, apiPath)
	return body, status, err
}

func (g *gitlabAdapter) doRequestWithHeaders(ctx context.Context, conn resolvedConnection, apiPath string) ([]byte, int, http.Header, error) {
	client, err := g.httpFactory(conn.Row.AllowPrivate, conn.AllowHTTP, conn.CustomCA)
	if err != nil {
		return nil, 0, nil, err
	}
	endpoint := strings.TrimRight(conn.Row.BaseURL, "/") + apiPath
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, 0, nil, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("PRIVATE-TOKEN", conn.Token)
	resp, err := client.Do(req)
	if err != nil {
		return nil, 0, nil, err
	}
	defer resp.Body.Close()
	raw, err := readBoundedBody(resp.Body)
	return raw, resp.StatusCode, resp.Header, err
}

func gitlabProjectIdentifier(repo RemoteRepoRef) string {
	if id := strings.TrimSpace(repo.RepoID); id != "" {
		return url.PathEscape(id)
	}
	if full := strings.Trim(strings.TrimSpace(repo.FullName), "/"); full != "" {
		return url.PathEscape(full)
	}
	return ""
}

// normalizeGitLabCloneURL aligns self-hosted GitLab clone URLs with the user-configured
// base URL scheme/host/port so reverse-proxied or containerized GitLab instances that
// advertise an internal hostname/scheme still clone cleanly over the configured endpoint.
func normalizeGitLabCloneURL(baseURL, httpURLToRepo, pathWithNamespace string) string {
	trimmedBase := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	trimmedPath := strings.Trim(strings.TrimSpace(pathWithNamespace), "/")
	if trimmedPath != "" {
		return trimmedBase + "/" + trimmedPath + ".git"
	}
	parsedBase, errBase := url.Parse(trimmedBase)
	parsedRepo, errRepo := url.Parse(strings.TrimSpace(httpURLToRepo))
	if errBase == nil && errRepo == nil && parsedBase.Host != "" {
		parsedRepo.Scheme = parsedBase.Scheme
		parsedRepo.Host = parsedBase.Host
		parsedRepo.User = nil
		return parsedRepo.String()
	}
	return strings.TrimSpace(httpURLToRepo)
}

func gitlabErrorMessage(body []byte) string {
	var payload struct {
		Message          any    `json:"message"`
		Error            string `json:"error"`
		ErrorDescription string `json:"error_description"`
	}
	if json.Unmarshal(body, &payload) == nil {
		if payload.ErrorDescription != "" {
			return payload.ErrorDescription
		}
		if payload.Error != "" {
			return payload.Error
		}
		if s, ok := payload.Message.(string); ok && strings.TrimSpace(s) != "" {
			return strings.TrimSpace(s)
		}
	}
	return "request failed"
}
