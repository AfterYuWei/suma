package gitprovider

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"path"
	"strconv"
	"strings"
	"time"

	gitrepo "github.com/suma/suma/server/internal/git"
)

type cnbAdapter struct {
	apiBase     string
	webBase     string
	httpFactory HTTPClientFactory
}

func newCNBAdapter(factory HTTPClientFactory) *cnbAdapter {
	return &cnbAdapter{
		webBase:     DefaultCNBWeb,
		httpFactory: factory,
	}
}

func (c *cnbAdapter) Verify(ctx context.Context, conn resolvedConnection) (AccountInfo, error) {
	body, status, err := c.doRequest(ctx, conn, "/user")
	if err != nil {
		return AccountInfo{}, err
	}
	if status == http.StatusUnauthorized || status == http.StatusForbidden {
		return AccountInfo{}, fmt.Errorf("CNB rejected the access token (%d)", status)
	}
	if status < 200 || status >= 300 {
		return AccountInfo{}, fmt.Errorf("CNB verification failed (%d): %s", status, cnbErrorMessage(body))
	}
	var payload struct {
		ID       any    `json:"id"`
		Username string `json:"username"`
		Nickname string `json:"nickname"`
		Login    string `json:"login"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return AccountInfo{}, errors.New("unable to parse CNB user response")
	}
	login := strings.TrimSpace(payload.Username)
	if login == "" {
		login = strings.TrimSpace(payload.Login)
	}
	if login == "" {
		login = strings.TrimSpace(payload.Nickname)
	}
	return AccountInfo{
		ID:    stringifyAnyID(payload.ID),
		Login: login,
		Type:  "user",
	}, nil
}

func (c *cnbAdapter) ListRepositories(ctx context.Context, conn resolvedConnection, query RepoQuery) (RepoPage, error) {
	perPage := query.PerPage
	if perPage <= 0 || perPage > 100 {
		perPage = 30
	}
	page := query.Page
	if page <= 0 {
		page = 1
	}
	params := url.Values{}
	params.Set("page", strconv.Itoa(page))
	params.Set("page_size", strconv.Itoa(perPage))
	if q := strings.TrimSpace(query.Search); q != "" {
		params.Set("search", q)
	}
	body, status, headers, err := c.doRequestWithHeaders(ctx, conn, "/user/repos?"+params.Encode())
	if err != nil {
		return RepoPage{}, err
	}
	if status < 200 || status >= 300 {
		return RepoPage{}, fmt.Errorf("CNB list repositories failed (%d): %s", status, cnbErrorMessage(body))
	}
	rows, err := decodeCNBRepoSlice(body)
	if err != nil {
		return RepoPage{}, err
	}
	namespaceFilter := strings.ToLower(strings.TrimSpace(query.Namespace))
	searchFilter := strings.ToLower(strings.TrimSpace(query.Search))
	items := make([]RemoteRepository, 0, len(rows))
	for _, row := range rows {
		fullName := strings.Trim(strings.TrimSpace(row.Path), "/")
		if fullName == "" {
			fullName = strings.Trim(strings.TrimSpace(row.FullName), "/")
		}
		if fullName == "" {
			fullName = strings.Trim(strings.TrimSpace(row.Slug), "/")
		}
		if fullName == "" {
			continue
		}
		name := strings.TrimSpace(row.Name)
		if name == "" {
			name = path.Base(fullName)
		}
		ns := ""
		if idx := strings.LastIndex(fullName, "/"); idx > 0 {
			ns = fullName[:idx]
		}
		if namespaceFilter != "" && !strings.EqualFold(ns, namespaceFilter) {
			continue
		}
		if searchFilter != "" && !strings.Contains(strings.ToLower(fullName+" "+row.Description), searchFilter) {
			continue
		}
		cloneURL := strings.TrimSpace(row.CloneURL)
		if cloneURL == "" {
			cloneURL = strings.TrimRight(c.webBase, "/") + "/" + fullName + ".git"
		}
		webURL := strings.TrimSpace(row.WebURL)
		if webURL == "" {
			webURL = strings.TrimRight(c.webBase, "/") + "/" + fullName
		}
		defaultBranch := strings.TrimSpace(row.DefaultBranch)
		if defaultBranch == "" {
			defaultBranch = "main"
		}
		private := row.Private
		if strings.EqualFold(row.VisibilityLevel, "Private") || strings.EqualFold(row.Visibility, "private") {
			private = true
		}
		id := stringifyAnyID(row.ID)
		if id == "" {
			id = fullName
		}
		items = append(items, RemoteRepository{
			ID:            id,
			Name:          name,
			FullName:      fullName,
			Namespace:     ns,
			CloneURL:      cloneURL,
			WebURL:        webURL,
			DefaultBranch: defaultBranch,
			Private:       private,
			Archived:      row.Archived || row.Freeze,
			Description:   row.Description,
			UpdatedAt:     row.UpdatedAt,
		})
	}
	total, _ := strconv.Atoi(strings.TrimSpace(headers.Get("X-Cnb-Total")))
	hasMore := len(rows) >= perPage && (total == 0 || page*perPage < total)
	return RepoPage{
		Items:   items,
		Page:    page,
		PerPage: perPage,
		HasMore: hasMore,
		Total:   total,
	}, nil
}

func (c *cnbAdapter) ListRefs(ctx context.Context, conn resolvedConnection, repo RemoteRepoRef) (RefList, error) {
	slug := encodeCNBSlug(repo.FullName)
	if slug == "" {
		return RefList{}, errors.New("CNB repository path is required")
	}
	result := RefList{Branches: []string{}, Tags: []string{}, Commits: []RemoteCommit{}}
	if metaBody, status, err := c.doRequest(ctx, conn, "/"+slug); err == nil && status >= 200 && status < 300 {
		var meta struct {
			DefaultBranch string `json:"default_branch"`
		}
		if json.Unmarshal(metaBody, &meta) == nil {
			result.DefaultBranch = meta.DefaultBranch
		}
	}

	branchBody, status, err := c.doRequest(ctx, conn, "/"+slug+"/-/git/branches?page=1&page_size=100")
	if err != nil {
		return RefList{}, err
	}
	if status < 200 || status >= 300 {
		return RefList{}, fmt.Errorf("CNB list branches failed (%d): %s", status, cnbErrorMessage(branchBody))
	}
	var branches []struct {
		Name string `json:"name"`
	}
	if err := json.Unmarshal(branchBody, &branches); err != nil {
		return RefList{}, errors.New("unable to parse CNB branches response")
	}
	for _, b := range branches {
		if b.Name != "" {
			result.Branches = append(result.Branches, b.Name)
		}
	}

	tagBody, tagStatus, tagErr := c.doRequest(ctx, conn, "/"+slug+"/-/git/tags?page=1&page_size=100")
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

	commitBody, commitStatus, commitErr := c.doRequest(ctx, conn, "/"+slug+"/-/git/commits?page=1&page_size=30")
	if commitErr == nil && commitStatus >= 200 && commitStatus < 300 {
		var commits []struct {
			SHA     string `json:"sha"`
			Title   string `json:"title"`
			Message string `json:"message"`
			Commit  struct {
				Message string `json:"message"`
				Author  struct {
					Name string     `json:"name"`
					Date *time.Time `json:"date"`
				} `json:"author"`
			} `json:"commit"`
		}
		if json.Unmarshal(commitBody, &commits) == nil {
			for _, item := range commits {
				msg := item.Commit.Message
				if strings.TrimSpace(msg) == "" {
					msg = item.Title
				}
				if strings.TrimSpace(msg) == "" {
					msg = item.Message
				}
				if commit, ok := makeRemoteCommit(item.SHA, msg, item.Commit.Author.Name, item.Commit.Author.Date); ok {
					result.Commits = append(result.Commits, commit)
				}
			}
		}
	}
	return result, nil
}

func (c *cnbAdapter) DetectComposeFiles(ctx context.Context, conn resolvedConnection, repo RemoteRepoRef, ref string) (ComposeDiscovery, error) {
	slug := encodeCNBSlug(repo.FullName)
	if slug == "" {
		return ComposeDiscovery{}, errors.New("CNB repository path is required")
	}
	rootEntries, status, err := c.listDirectory(ctx, conn, slug, "", ref)
	if err != nil {
		return ComposeDiscovery{}, err
	}
	if status == http.StatusNotFound {
		return ComposeDiscovery{ComposeFiles: []string{}, EnvironmentFiles: []string{}}, nil
	}
	var paths []string
	var subDirs []string
	for _, entry := range rootEntries {
		entryPath := strings.TrimPrefix(entry.Path, "/")
		if entryPath == "" {
			entryPath = entry.Name
		}
		if entry.Type == "dir" || entry.Type == "tree" {
			subDirs = append(subDirs, entryPath)
		} else if entryPath != "" {
			paths = append(paths, entryPath)
		}
	}
	const maxSubDirs = 8
	truncated := len(subDirs) > maxSubDirs
	if len(subDirs) > maxSubDirs {
		subDirs = subDirs[:maxSubDirs]
	}
	for _, dir := range subDirs {
		entries, _, dirErr := c.listDirectory(ctx, conn, slug, dir, ref)
		if dirErr != nil {
			continue
		}
		for _, entry := range entries {
			entryPath := strings.TrimPrefix(entry.Path, "/")
			if entryPath == "" && entry.Name != "" {
				entryPath = dir + "/" + entry.Name
			}
			if entry.Type != "dir" && entry.Type != "tree" && entryPath != "" {
				paths = append(paths, entryPath)
			}
		}
	}
	return classifyDiscoveredPaths(paths, truncated), nil
}

type cnbContentEntry struct {
	Name string `json:"name"`
	Path string `json:"path"`
	Type string `json:"type"`
}

func (c *cnbAdapter) listDirectory(ctx context.Context, conn resolvedConnection, encodedSlug, dirPath, ref string) ([]cnbContentEntry, int, error) {
	apiPath := "/" + encodedSlug + "/-/git/contents"
	if dirPath != "" {
		parts := strings.Split(strings.Trim(dirPath, "/"), "/")
		escaped := make([]string, 0, len(parts))
		for _, part := range parts {
			escaped = append(escaped, url.PathEscape(part))
		}
		apiPath += "/" + strings.Join(escaped, "/")
	}
	if strings.TrimSpace(ref) != "" {
		apiPath += "?ref=" + url.QueryEscape(strings.TrimSpace(ref))
	}
	body, status, err := c.doRequest(ctx, conn, apiPath)
	if err != nil {
		return nil, status, err
	}
	if status == http.StatusNotFound {
		return nil, status, nil
	}
	if status < 200 || status >= 300 {
		return nil, status, fmt.Errorf("CNB contents lookup failed (%d): %s", status, cnbErrorMessage(body))
	}
	var list []cnbContentEntry
	if err := json.Unmarshal(body, &list); err == nil {
		return list, status, nil
	}
	var wrapped struct {
		Entries []cnbContentEntry `json:"entries"`
	}
	if err := json.Unmarshal(body, &wrapped); err == nil && len(wrapped.Entries) > 0 {
		return wrapped.Entries, status, nil
	}
	return nil, status, nil
}

func (c *cnbAdapter) ReadFile(ctx context.Context, conn resolvedConnection, repo RemoteRepoRef, ref, filePath string) (RemoteFileContent, error) {
	slug := encodeCNBSlug(repo.FullName)
	if slug == "" {
		return RemoteFileContent{}, errors.New("CNB repository path is required")
	}
	cleanPath, err := normalizeRepoFilePath(filePath)
	if err != nil {
		return RemoteFileContent{}, err
	}
	parts := strings.Split(cleanPath, "/")
	escaped := make([]string, 0, len(parts))
	for _, part := range parts {
		escaped = append(escaped, url.PathEscape(part))
	}
	apiPath := "/" + slug + "/-/git/contents/" + strings.Join(escaped, "/")
	if trimmedRef := strings.TrimSpace(ref); trimmedRef != "" {
		apiPath += "?ref=" + url.QueryEscape(trimmedRef)
	}
	body, status, err := c.doRequest(ctx, conn, apiPath)
	if err != nil {
		return RemoteFileContent{}, err
	}
	if status == http.StatusNotFound {
		return RemoteFileContent{}, ErrFileNotFound
	}
	if status < 200 || status >= 300 {
		return RemoteFileContent{}, fmt.Errorf("CNB file preview failed (%d): %s", status, cnbErrorMessage(body))
	}
	var payload struct {
		Type     string `json:"type"`
		Encoding string `json:"encoding"`
		Content  string `json:"content"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return RemoteFileContent{}, errors.New("unable to parse CNB file response")
	}
	if payload.Type == "dir" || payload.Type == "tree" {
		return RemoteFileContent{}, errors.New("selected path is not a file")
	}
	raw := []byte(payload.Content)
	if strings.EqualFold(payload.Encoding, "base64") {
		cleaned := strings.NewReplacer("\n", "", "\r", "").Replace(payload.Content)
		decoded, decodeErr := base64.StdEncoding.DecodeString(cleaned)
		if decodeErr != nil {
			return RemoteFileContent{}, errors.New("unable to decode CNB file content")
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

func (c *cnbAdapter) CloneCredential(_ context.Context, conn resolvedConnection) (gitrepo.CredentialMaterial, error) {
	if strings.TrimSpace(conn.Token) == "" {
		return gitrepo.CredentialMaterial{}, errors.New("CNB access token is missing")
	}
	return gitrepo.CredentialMaterial{
		AuthType:  gitrepo.AuthHTTPToken,
		Username:  "cnb",
		Secret:    conn.Token,
		AllowHTTP: false,
	}, nil
}

func (c *cnbAdapter) doRequest(ctx context.Context, conn resolvedConnection, apiPath string) ([]byte, int, error) {
	body, status, _, err := c.doRequestWithHeaders(ctx, conn, apiPath)
	return body, status, err
}

func (c *cnbAdapter) doRequestWithHeaders(ctx context.Context, conn resolvedConnection, apiPath string) ([]byte, int, http.Header, error) {
	client, err := c.httpFactory(false, false, "")
	if err != nil {
		return nil, 0, nil, err
	}
	base := conn.Row.BaseURL
	if c.apiBase != "" {
		base = c.apiBase
	}
	endpoint := strings.TrimRight(base, "/") + apiPath
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, 0, nil, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Authorization", "Bearer "+conn.Token)
	resp, err := client.Do(req)
	if err != nil {
		return nil, 0, nil, err
	}
	defer resp.Body.Close()
	raw, err := readBoundedBody(resp.Body)
	return raw, resp.StatusCode, resp.Header, err
}

type cnbRepoRow struct {
	ID              any        `json:"id"`
	Name            string     `json:"name"`
	Path            string     `json:"path"`
	FullName        string     `json:"full_name"`
	Slug            string     `json:"slug"`
	CloneURL        string     `json:"clone_url"`
	WebURL          string     `json:"web_url"`
	DefaultBranch   string     `json:"default_branch"`
	Private         bool       `json:"private"`
	Visibility      string     `json:"visibility"`
	VisibilityLevel string     `json:"visibility_level"`
	Archived        bool       `json:"archived"`
	Freeze          bool       `json:"freeze"`
	Description     string     `json:"description"`
	UpdatedAt       *time.Time `json:"updated_at"`
}

func decodeCNBRepoSlice(body []byte) ([]cnbRepoRow, error) {
	var direct []cnbRepoRow
	if err := json.Unmarshal(body, &direct); err == nil {
		return direct, nil
	}
	var wrapped struct {
		Items []cnbRepoRow `json:"items"`
		Data  []cnbRepoRow `json:"data"`
		Repos []cnbRepoRow `json:"repos"`
	}
	if err := json.Unmarshal(body, &wrapped); err != nil {
		return nil, errors.New("unable to parse CNB repositories response")
	}
	if len(wrapped.Items) > 0 {
		return wrapped.Items, nil
	}
	if len(wrapped.Data) > 0 {
		return wrapped.Data, nil
	}
	return wrapped.Repos, nil
}

func encodeCNBSlug(fullName string) string {
	trimmed := strings.Trim(strings.TrimSpace(fullName), "/")
	if trimmed == "" {
		return ""
	}
	parts := strings.Split(trimmed, "/")
	escaped := make([]string, 0, len(parts))
	for _, part := range parts {
		if part == "" || part == "." || part == ".." {
			return ""
		}
		escaped = append(escaped, url.PathEscape(part))
	}
	return strings.Join(escaped, "/")
}

func stringifyAnyID(value any) string {
	switch v := value.(type) {
	case string:
		return strings.TrimSpace(v)
	case float64:
		return strconv.FormatInt(int64(v), 10)
	case int64:
		return strconv.FormatInt(v, 10)
	case int:
		return strconv.Itoa(v)
	default:
		return ""
	}
}

func cnbErrorMessage(body []byte) string {
	var payload struct {
		ErrMsg  string `json:"errmsg"`
		Message string `json:"message"`
	}
	if json.Unmarshal(body, &payload) == nil {
		if strings.TrimSpace(payload.ErrMsg) != "" {
			return strings.TrimSpace(payload.ErrMsg)
		}
		if strings.TrimSpace(payload.Message) != "" {
			return strings.TrimSpace(payload.Message)
		}
	}
	return "request failed"
}
