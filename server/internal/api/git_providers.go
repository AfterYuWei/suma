package api

import (
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/suma/suma/server/internal/gitprovider"
)

func registerGitProviderRoutes(v1 gin.IRouter, deps Dependencies) {
	if deps.GitProviders == nil {
		return
	}
	group := v1.Group("/git-providers")

	// Browser top-level redirect callbacks from GitHub App Manifest & Installation flows.
	group.GET("/github/manifest/callback", func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		token, _ := c.Cookie(sessionCookie)
		user, err := deps.Auth.Authenticate(c.Request.Context(), token)
		if err != nil {
			c.Redirect(http.StatusFound, "/authentication?tab=git-providers&provider_error=auth_required")
			return
		}
		c.Set("user", user)
		state := strings.TrimSpace(c.Query("state"))
		code := strings.TrimSpace(c.Query("code"))
		installURL, appRow, err := deps.GitProviders.CompleteGitHubManifest(c.Request.Context(), user.ID, state, code)
		if err != nil {
			codeName := "manifest_failed"
			if errors.Is(err, gitprovider.ErrStateInvalid) {
				codeName = "state_invalid"
			}
			recordAudit(c, deps.Audit, "git.provider.github_app_create", "git_provider_app", "github", "failed")
			c.Redirect(http.StatusFound, "/authentication?tab=git-providers&provider_error="+url.QueryEscape(codeName))
			return
		}
		recordAudit(c, deps.Audit, "git.provider.github_app_create", "git_provider_app", appRow.Name, "success")
		c.Redirect(http.StatusFound, installURL)
	})

	group.GET("/github/install/callback", func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		token, _ := c.Cookie(sessionCookie)
		user, err := deps.Auth.Authenticate(c.Request.Context(), token)
		if err != nil {
			c.Redirect(http.StatusFound, "/authentication?tab=git-providers&provider_error=auth_required")
			return
		}
		c.Set("user", user)
		state := strings.TrimSpace(c.Query("state"))
		installID, parseErr := strconv.ParseInt(strings.TrimSpace(c.Query("installation_id")), 10, 64)
		if parseErr != nil || installID <= 0 {
			c.Redirect(http.StatusFound, "/authentication?tab=git-providers&provider_error=install_cancelled")
			return
		}
		conn, err := deps.GitProviders.CompleteGitHubInstall(c.Request.Context(), user.ID, state, installID)
		if err != nil {
			codeName := "install_failed"
			if errors.Is(err, gitprovider.ErrStateInvalid) {
				codeName = "state_invalid"
			}
			recordAudit(c, deps.Audit, "git.provider.create", "git_provider_connection", "github", "failed")
			c.Redirect(http.StatusFound, "/authentication?tab=git-providers&provider_error="+url.QueryEscape(codeName))
			return
		}
		recordAudit(c, deps.Audit, "git.provider.create", "git_provider_connection", conn.Name, "success")
		c.Redirect(http.StatusFound, "/authentication?tab=git-providers&connected="+strconv.FormatUint(uint64(conn.ID), 10))
	})

	authed := group.Group("", requireAuth(deps.Auth))

	authed.GET("/connections", func(c *gin.Context) {
		rows, err := deps.GitProviders.List(c.Request.Context())
		if err != nil {
			failure(c, http.StatusInternalServerError, 23001, "Unable to list Git provider connections")
			return
		}
		success(c, rows)
	})

	authed.POST("/connections", func(c *gin.Context) {
		var input gitprovider.TokenConnectionInput
		if c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 23002, "Invalid Git provider connection request")
			return
		}
		row, err := deps.GitProviders.CreateTokenConnection(c.Request.Context(), input)
		if err != nil {
			failure(c, http.StatusUnprocessableEntity, 23003, err.Error())
			return
		}
		recordAudit(c, deps.Audit, "git.provider.create", "git_provider_connection", row.Name, "success")
		c.JSON(http.StatusCreated, envelope{Code: 0, Message: "success", Data: row})
	})

	authed.PUT("/connections/:id", func(c *gin.Context) {
		id, err := strconv.ParseUint(c.Param("id"), 10, 64)
		if err != nil || id == 0 {
			failure(c, http.StatusBadRequest, 23004, "Invalid provider connection ID")
			return
		}
		var input gitprovider.ConnectionUpdateInput
		if c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 23002, "Invalid Git provider connection update")
			return
		}
		row, err := deps.GitProviders.UpdateConnection(c.Request.Context(), uint(id), input)
		if err != nil {
			status := http.StatusUnprocessableEntity
			if errors.Is(err, gitprovider.ErrNotFound) {
				status = http.StatusNotFound
			}
			failure(c, status, 23005, err.Error())
			return
		}
		recordAudit(c, deps.Audit, "git.provider.update", "git_provider_connection", row.Name, "success")
		success(c, row)
	})

	authed.DELETE("/connections/:id", func(c *gin.Context) {
		id, err := strconv.ParseUint(c.Param("id"), 10, 64)
		if err != nil || id == 0 {
			failure(c, http.StatusBadRequest, 23004, "Invalid provider connection ID")
			return
		}
		if err := deps.GitProviders.DeleteConnection(c.Request.Context(), uint(id)); err != nil {
			status := http.StatusInternalServerError
			if errors.Is(err, gitprovider.ErrNotFound) {
				status = http.StatusNotFound
			} else if errors.Is(err, gitprovider.ErrInUse) {
				status = http.StatusConflict
			}
			failure(c, status, 23006, err.Error())
			return
		}
		recordAudit(c, deps.Audit, "git.provider.remove", "git_provider_connection", c.Param("id"), "success")
		success(c, gin.H{"id": id})
	})

	authed.POST("/connections/:id/verify", func(c *gin.Context) {
		id, err := strconv.ParseUint(c.Param("id"), 10, 64)
		if err != nil || id == 0 {
			failure(c, http.StatusBadRequest, 23004, "Invalid provider connection ID")
			return
		}
		row, err := deps.GitProviders.VerifyConnection(c.Request.Context(), uint(id))
		if err != nil {
			status := http.StatusUnprocessableEntity
			if errors.Is(err, gitprovider.ErrNotFound) {
				status = http.StatusNotFound
			}
			failure(c, status, 23007, err.Error())
			return
		}
		success(c, row)
	})

	authed.POST("/connections/node-grants", func(c *gin.Context) {
		var input struct {
			Grants []gitprovider.ProviderNodeGrant `json:"grants"`
		}
		if c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 23008, "Invalid Git provider node grants")
			return
		}
		if err := deps.GitProviders.GrantNodes(c.Request.Context(), input.Grants); err != nil {
			failure(c, http.StatusUnprocessableEntity, 23009, err.Error())
			return
		}
		for _, grant := range input.Grants {
			recordAudit(c, deps.Audit, "git.provider.grant", "git_provider_connection", strconv.FormatUint(uint64(grant.ConnectionID), 10), "success")
		}
		success(c, gin.H{})
	})

	authed.POST("/github/manifest/start", func(c *gin.Context) {
		var input gitprovider.ManifestStartInput
		if c.Request.ContentLength > 0 && c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 23010, "Invalid GitHub authorization request")
			return
		}
		user := currentUser(c)
		result, err := deps.GitProviders.StartGitHubManifest(c.Request.Context(), user.ID, input)
		if err != nil {
			status := http.StatusUnprocessableEntity
			if errors.Is(err, gitprovider.ErrOriginNotSet) {
				status = http.StatusPreconditionFailed
			}
			failure(c, status, 23011, err.Error())
			return
		}
		success(c, result)
	})

	authed.POST("/github/apps/:appID/install/start", func(c *gin.Context) {
		appID, err := strconv.ParseUint(c.Param("appID"), 10, 64)
		if err != nil || appID == 0 {
			failure(c, http.StatusBadRequest, 23012, "Invalid GitHub App ID")
			return
		}
		var input gitprovider.InstallStartInput
		if c.Request.ContentLength > 0 && c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 23010, "Invalid GitHub installation request")
			return
		}
		user := currentUser(c)
		result, err := deps.GitProviders.StartGitHubInstall(c.Request.Context(), user.ID, uint(appID), input)
		if err != nil {
			status := http.StatusUnprocessableEntity
			if errors.Is(err, gitprovider.ErrOriginNotSet) {
				status = http.StatusPreconditionFailed
			}
			failure(c, status, 23013, err.Error())
			return
		}
		success(c, result)
	})

	authed.GET("/connections/:id/repositories", func(c *gin.Context) {
		id, err := strconv.ParseUint(c.Param("id"), 10, 64)
		if err != nil || id == 0 {
			failure(c, http.StatusBadRequest, 23004, "Invalid provider connection ID")
			return
		}
		page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
		perPage, _ := strconv.Atoi(c.DefaultQuery("per_page", "30"))
		refresh := c.Query("refresh") == "1" || c.Query("refresh") == "true"
		result, err := deps.GitProviders.ListRepositories(c.Request.Context(), uint(id), gitprovider.RepoQuery{
			Search:    c.Query("q"),
			Namespace: c.Query("namespace"),
			Page:      page,
			PerPage:   perPage,
			Refresh:   refresh,
		})
		if err != nil {
			status := http.StatusBadGateway
			if errors.Is(err, gitprovider.ErrNotFound) {
				status = http.StatusNotFound
			}
			failure(c, status, 23014, err.Error())
			return
		}
		success(c, result)
	})

	authed.GET("/connections/:id/refs", func(c *gin.Context) {
		id, err := strconv.ParseUint(c.Param("id"), 10, 64)
		if err != nil || id == 0 {
			failure(c, http.StatusBadRequest, 23004, "Invalid provider connection ID")
			return
		}
		repoRef := gitprovider.RemoteRepoRef{
			RepoID:   strings.TrimSpace(c.Query("repo_id")),
			FullName: strings.TrimSpace(c.Query("repo")),
		}
		if repoRef.RepoID == "" && repoRef.FullName == "" {
			failure(c, http.StatusBadRequest, 23015, "repo or repo_id query parameter is required")
			return
		}
		result, err := deps.GitProviders.ListRefs(c.Request.Context(), uint(id), repoRef)
		if err != nil {
			status := http.StatusBadGateway
			if errors.Is(err, gitprovider.ErrNotFound) {
				status = http.StatusNotFound
			}
			failure(c, status, 23016, err.Error())
			return
		}
		success(c, result)
	})

	authed.GET("/connections/:id/compose-files", func(c *gin.Context) {
		id, err := strconv.ParseUint(c.Param("id"), 10, 64)
		if err != nil || id == 0 {
			failure(c, http.StatusBadRequest, 23004, "Invalid provider connection ID")
			return
		}
		repoRef := gitprovider.RemoteRepoRef{
			RepoID:   strings.TrimSpace(c.Query("repo_id")),
			FullName: strings.TrimSpace(c.Query("repo")),
		}
		if repoRef.RepoID == "" && repoRef.FullName == "" {
			failure(c, http.StatusBadRequest, 23015, "repo or repo_id query parameter is required")
			return
		}
		result, err := deps.GitProviders.DetectComposeFiles(c.Request.Context(), uint(id), repoRef, strings.TrimSpace(c.Query("ref")))
		if err != nil {
			status := http.StatusBadGateway
			if errors.Is(err, gitprovider.ErrNotFound) {
				status = http.StatusNotFound
			}
			failure(c, status, 23017, err.Error())
			return
		}
		success(c, result)
	})

	authed.GET("/connections/:id/file", func(c *gin.Context) {
		id, err := strconv.ParseUint(c.Param("id"), 10, 64)
		if err != nil || id == 0 {
			failure(c, http.StatusBadRequest, 23004, "Invalid provider connection ID")
			return
		}
		repoRef := gitprovider.RemoteRepoRef{
			RepoID:   strings.TrimSpace(c.Query("repo_id")),
			FullName: strings.TrimSpace(c.Query("repo")),
		}
		if repoRef.RepoID == "" && repoRef.FullName == "" {
			failure(c, http.StatusBadRequest, 23015, "repo or repo_id query parameter is required")
			return
		}
		filePath := strings.TrimSpace(c.Query("path"))
		if filePath == "" {
			failure(c, http.StatusBadRequest, 23018, "path query parameter is required")
			return
		}
		result, err := deps.GitProviders.ReadFile(c.Request.Context(), uint(id), repoRef, strings.TrimSpace(c.Query("ref")), filePath)
		if err != nil {
			status := http.StatusBadGateway
			if errors.Is(err, gitprovider.ErrNotFound) || errors.Is(err, gitprovider.ErrFileNotFound) {
				status = http.StatusNotFound
			}
			failure(c, status, 23019, err.Error())
			return
		}
		success(c, result)
	})
}
