package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
	"github.com/suma/suma/server/internal/agenthub"
	"github.com/suma/suma/server/internal/audit"
	"github.com/suma/suma/server/internal/auth"
	cdService "github.com/suma/suma/server/internal/cd"
	"github.com/suma/suma/server/internal/cleanup"
	composeService "github.com/suma/suma/server/internal/compose"
	containerdomain "github.com/suma/suma/server/internal/container"
	"github.com/suma/suma/server/internal/containerfiles"
	containermonitor "github.com/suma/suma/server/internal/containermonitor"
	credentialService "github.com/suma/suma/server/internal/credential"
	"github.com/suma/suma/server/internal/database"
	"github.com/suma/suma/server/internal/docker"
	gitService "github.com/suma/suma/server/internal/git"
	"github.com/suma/suma/server/internal/gitprovider"
	imageService "github.com/suma/suma/server/internal/image"
	"github.com/suma/suma/server/internal/imageupdate"
	monitorService "github.com/suma/suma/server/internal/monitor"
	networkService "github.com/suma/suma/server/internal/network"
	nodeService "github.com/suma/suma/server/internal/node"
	"github.com/suma/suma/server/internal/notification"
	"github.com/suma/suma/server/internal/projectcd"
	"github.com/suma/suma/server/internal/projectlogs"
	settingsService "github.com/suma/suma/server/internal/settings"
	systemService "github.com/suma/suma/server/internal/system"
	"github.com/suma/suma/server/internal/task"
	"github.com/suma/suma/server/internal/taskcenter"
	volumeService "github.com/suma/suma/server/internal/volume"
	"github.com/suma/suma/server/webui"
	"gorm.io/gorm"
)

const sessionCookie = "suma_session"

type Dependencies struct {
	ProjectCD           *projectcd.Service
	ContainerMonitoring *containermonitor.Service
	Notifications       *notification.Service
	ProjectLogs         *projectlogs.Service
	Cleanup             *cleanup.Service
	Engine              docker.Engine
	Containers          containerdomain.Service
	Files               *containerfiles.Service
	Auth                *auth.Service
	Audit               *audit.Service
	Tasks               *task.Service
	Images              *imageService.Service
	Networks            networkService.Service
	Volumes             volumeService.Service
	Compose             *composeService.Service
	ComposeRunner       *composeService.CLIRunner
	CD                  *cdService.Service
	GitCredentials      *gitService.CredentialService
	GitProviders        *gitprovider.Service
	RegistryCredentials *credentialService.RegistryService
	Settings            *settingsService.Service
	Monitor             *monitorService.Service
	System              *systemService.Service
	Nodes               *nodeService.Service
	TaskCenter          *taskcenter.Service
	TaskCenterKinds     *taskcenter.Registry
	ImageUpdates        *imageupdate.Service
	Agents              *agenthub.Hub
	AgentPublicURL      string
	CookieSecure        bool
}
type credentials struct {
	Username string `json:"username" binding:"required"`
	Password string `json:"password" binding:"required"`
}
type initializeRequest struct {
	SetupToken      string `json:"setup_token" binding:"required"`
	Username        string `json:"username" binding:"required"`
	Nickname        string `json:"nickname"`
	Email           string `json:"email" binding:"required"`
	Password        string `json:"password" binding:"required"`
	ConfirmPassword string `json:"confirm_password" binding:"required"`
}
type profileRequest struct {
	Username        string `json:"username" binding:"required"`
	Nickname        string `json:"nickname"`
	Email           string `json:"email" binding:"required"`
	CurrentPassword string `json:"current_password"`
}
type passwordRequest struct {
	CurrentPassword string `json:"current_password" binding:"required"`
	NewPassword     string `json:"new_password" binding:"required"`
	ConfirmPassword string `json:"confirm_password" binding:"required"`
}
type twoFactorLoginRequest struct {
	ChallengeToken string `json:"challenge_token" binding:"required"`
	Code           string `json:"code" binding:"required"`
}
type twoFactorPasswordRequest struct {
	CurrentPassword string `json:"current_password" binding:"required"`
}
type twoFactorVerifyRequest struct {
	CurrentPassword string `json:"current_password"`
	Code            string `json:"code" binding:"required"`
}

func NewRouter(deps Dependencies) *gin.Engine {
	router := gin.New()
	_ = router.SetTrustedProxies(nil)
	router.Use(gin.Recovery(), requestID(), securityHeaders(), securityBoundary(deps.Settings))
	loginAttempts := newLoginLimiter()
	setupAttempts := newLoginLimiter()
	v1 := router.Group("/api/v1")
	registerProjectCDRoutes(v1, deps)
	registerMonitoringRoutes(v1, deps)
	registerNotificationRoutes(v1, deps)
	registerProjectLogRoutes(router, v1, deps)
	registerTaskCenterRoutes(v1, deps)
	registerGitProviderRoutes(v1, deps)

	v1.GET("/auth/status", func(c *gin.Context) {
		needsSetup, err := deps.Auth.NeedsSetup(c.Request.Context())
		if err != nil {
			failure(c, http.StatusInternalServerError, 11000, "Unable to read setup status")
			return
		}
		success(c, gin.H{"needs_setup": needsSetup})
	})
	v1.POST("/auth/initialize", func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 16<<10)
		if delay := setupAttempts.admit("setup:"+requestClientIP(c), 10, 5*time.Minute); delay > 0 {
			c.Header("Retry-After", retryAfter(delay))
			failure(c, http.StatusTooManyRequests, 11011, "Too many initialization attempts")
			return
		}
		var input initializeRequest
		if c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 11001, "Initialization key, username, email, and password are required")
			return
		}
		if input.Password != input.ConfirmPassword {
			failure(c, http.StatusBadRequest, 11002, "Passwords do not match")
			return
		}
		user, err := deps.Auth.InitializeWithToken(c.Request.Context(), input.SetupToken, input.Username, input.Email, input.Nickname, input.Password)
		if err != nil {
			status := http.StatusBadRequest
			if errors.Is(err, auth.ErrAlreadyInitialized) {
				status = http.StatusConflict
			} else if errors.Is(err, auth.ErrSetupKeyInvalid) {
				status = http.StatusForbidden
			} else if errors.Is(err, auth.ErrSetupKeyExpired) {
				status = http.StatusGone
			} else if errors.Is(err, auth.ErrSetupKeyUnavailable) {
				status = http.StatusServiceUnavailable
			}
			if status == http.StatusBadRequest {
				failure(c, status, 11003, err.Error())
			} else {
				failure(c, status, 11003, "Unable to initialize administrator: "+err.Error())
			}
			return
		}
		c.JSON(http.StatusCreated, envelope{Code: 0, Message: "success", Data: user})
	})
	v1.POST("/auth/login", func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 16<<10)
		var input credentials
		if c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 11001, "Username and password are required")
			return
		}
		ip := requestClientIP(c)
		if delay := loginAttempts.admitIP(ip); delay > 0 {
			c.Header("Retry-After", retryAfter(delay))
			failure(c, http.StatusTooManyRequests, 11009, "Too many login attempts")
			return
		}
		principal, err := deps.Auth.LoginPrincipalKey(c.Request.Context(), input.Username)
		if err != nil {
			failure(c, http.StatusServiceUnavailable, 11010, "Unable to verify login")
			return
		}
		if delay := loginAttempts.admitAccount(principal); delay > 0 {
			c.Header("Retry-After", retryAfter(delay))
			failure(c, http.StatusTooManyRequests, 11009, "Too many login attempts")
			return
		}
		result, err := deps.Auth.StartLogin(c.Request.Context(), input.Username, input.Password, ip)
		if err != nil {
			if deps.Notifications != nil {
				deps.Notifications.LoginFailed(c.Request.Context(), input.Username, ip)
			}
			failure(c, http.StatusUnauthorized, 11004, "Invalid username or password")
			return
		}
		if result.RequiresTwoFactor {
			success(c, gin.H{"requires_two_factor": true, "challenge_token": result.ChallengeToken})
			return
		}
		setSessionCookie(c, result.Token, deps.CookieSecure)
		_ = deps.Audit.Record(c.Request.Context(), &result.User.ID, "login", "session", result.User.Username, requestClientIP(c), "success")
		success(c, gin.H{"requires_two_factor": false, "user": result.User})
	})
	v1.POST("/auth/two-factor", func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		var input twoFactorLoginRequest
		if c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 11007, "Challenge token and verification code are required")
			return
		}
		token, user, err := deps.Auth.CompleteTwoFactorLogin(c.Request.Context(), input.ChallengeToken, input.Code, requestClientIP(c))
		if err != nil {
			if deps.Notifications != nil && !errors.Is(err, auth.ErrTwoFactorStore) {
				deps.Notifications.LoginFailed(c.Request.Context(), "", requestClientIP(c))
			}
			status := http.StatusUnauthorized
			if errors.Is(err, auth.ErrTwoFactorStore) {
				status = http.StatusInternalServerError
			}
			failure(c, status, 11008, "Invalid or expired verification code")
			return
		}
		setSessionCookie(c, token, deps.CookieSecure)
		_ = deps.Audit.Record(c.Request.Context(), &user.ID, "login", "session", user.Username, requestClientIP(c), "success")
		success(c, user)
	})
	v1.POST("/auth/logout", func(c *gin.Context) {
		token, _ := c.Cookie(sessionCookie)
		if err := deps.Auth.Logout(c.Request.Context(), token); err != nil {
			failure(c, http.StatusInternalServerError, 11005, "Unable to log out")
			return
		}
		clearSessionCookie(c, deps.CookieSecure)
		success(c, gin.H{})
	})
	v1.GET("/auth/session", requireAuth(deps.Auth), func(c *gin.Context) { user, _ := c.Get("user"); success(c, user) })

	account := v1.Group("/account", requireAuth(deps.Auth))
	registerPasskeyRoutes(v1, account, deps)
	account.PUT("/profile", func(c *gin.Context) {
		user := currentUser(c)
		var input profileRequest
		if c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 11101, "Username and email are required")
			recordAccountAudit(deps.Audit, c, user, "account.profile.update", "failed")
			return
		}
		updated, err := deps.Auth.UpdateProfile(c.Request.Context(), user.ID, auth.ProfileInput{Username: input.Username, Nickname: input.Nickname, Email: input.Email, CurrentPassword: input.CurrentPassword})
		if err != nil {
			status := http.StatusBadRequest
			if errors.Is(err, auth.ErrCurrentPassword) {
				status = http.StatusForbidden
			}
			if errors.Is(err, auth.ErrIdentityConflict) {
				status = http.StatusConflict
			}
			failure(c, status, 11102, err.Error())
			recordAccountAudit(deps.Audit, c, user, "account.profile.update", "failed")
			return
		}
		recordAccountAudit(deps.Audit, c, updated, "account.profile.update", "success")
		success(c, updated)
	})
	account.PUT("/password", func(c *gin.Context) {
		user := currentUser(c)
		var input passwordRequest
		if c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 11103, "Current and new passwords are required")
			recordAccountAudit(deps.Audit, c, user, "account.password.change", "failed")
			return
		}
		if input.NewPassword != input.ConfirmPassword {
			failure(c, http.StatusBadRequest, 11104, "Passwords do not match")
			recordAccountAudit(deps.Audit, c, user, "account.password.change", "failed")
			return
		}
		token, _ := c.Cookie(sessionCookie)
		if err := deps.Auth.ChangePassword(c.Request.Context(), user.ID, token, auth.PasswordInput{CurrentPassword: input.CurrentPassword, NewPassword: input.NewPassword}); err != nil {
			status := http.StatusBadRequest
			if errors.Is(err, auth.ErrCurrentPassword) {
				status = http.StatusForbidden
			}
			failure(c, status, 11105, err.Error())
			recordAccountAudit(deps.Audit, c, user, "account.password.change", "failed")
			return
		}
		recordAccountAudit(deps.Audit, c, user, "account.password.change", "success")
		success(c, gin.H{})
	})
	account.GET("/two-factor", func(c *gin.Context) {
		status, err := deps.Auth.TwoFactorStatus(c.Request.Context(), currentUser(c).ID)
		if err != nil {
			failure(c, http.StatusInternalServerError, 11111, "Unable to read two-factor status")
			return
		}
		success(c, status)
	})
	account.POST("/two-factor/setup", func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		user := currentUser(c)
		var input twoFactorPasswordRequest
		if c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 11112, "Current password is required")
			recordAccountAudit(deps.Audit, c, user, "account.two_factor.setup", "failed")
			return
		}
		setup, err := deps.Auth.BeginTwoFactorSetup(c.Request.Context(), user.ID, input.CurrentPassword)
		if err != nil {
			status := http.StatusBadRequest
			if errors.Is(err, auth.ErrCurrentPassword) {
				status = http.StatusForbidden
			} else if errors.Is(err, auth.ErrTwoFactorEnabled) {
				status = http.StatusConflict
			} else if errors.Is(err, auth.ErrTwoFactorStore) {
				status = http.StatusInternalServerError
			}
			failure(c, status, 11113, err.Error())
			recordAccountAudit(deps.Audit, c, user, "account.two_factor.setup", "failed")
			return
		}
		recordAccountAudit(deps.Audit, c, user, "account.two_factor.setup", "success")
		success(c, setup)
	})
	account.POST("/two-factor/enable", func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		user := currentUser(c)
		var input twoFactorVerifyRequest
		if c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 11114, "Verification code is required")
			recordAccountAudit(deps.Audit, c, user, "account.two_factor.enable", "failed")
			return
		}
		token, _ := c.Cookie(sessionCookie)
		codes, err := deps.Auth.ConfirmTwoFactorSetup(c.Request.Context(), user.ID, token, input.Code)
		if err != nil {
			status := http.StatusBadRequest
			if errors.Is(err, auth.ErrTwoFactorEnabled) {
				status = http.StatusConflict
			} else if errors.Is(err, auth.ErrTwoFactorStore) {
				status = http.StatusInternalServerError
			}
			failure(c, status, 11115, err.Error())
			recordAccountAudit(deps.Audit, c, user, "account.two_factor.enable", "failed")
			return
		}
		recordAccountAudit(deps.Audit, c, user, "account.two_factor.enable", "success")
		success(c, codes)
	})
	account.POST("/two-factor/recovery-codes", func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		user := currentUser(c)
		var input twoFactorVerifyRequest
		if c.ShouldBindJSON(&input) != nil || input.CurrentPassword == "" {
			failure(c, http.StatusBadRequest, 11116, "Current password and verification code are required")
			recordAccountAudit(deps.Audit, c, user, "account.two_factor.recovery_codes", "failed")
			return
		}
		token, _ := c.Cookie(sessionCookie)
		codes, err := deps.Auth.RegenerateRecoveryCodes(c.Request.Context(), user.ID, token, input.CurrentPassword, input.Code)
		if err != nil {
			status := http.StatusBadRequest
			if errors.Is(err, auth.ErrCurrentPassword) || errors.Is(err, auth.ErrInvalidTwoFactor) {
				status = http.StatusForbidden
			} else if errors.Is(err, auth.ErrTwoFactorStore) {
				status = http.StatusInternalServerError
			}
			failure(c, status, 11117, err.Error())
			recordAccountAudit(deps.Audit, c, user, "account.two_factor.recovery_codes", "failed")
			return
		}
		recordAccountAudit(deps.Audit, c, user, "account.two_factor.recovery_codes", "success")
		success(c, codes)
	})
	account.DELETE("/two-factor", func(c *gin.Context) {
		user := currentUser(c)
		var input twoFactorVerifyRequest
		if c.ShouldBindJSON(&input) != nil || input.CurrentPassword == "" {
			failure(c, http.StatusBadRequest, 11118, "Current password and verification code are required")
			recordAccountAudit(deps.Audit, c, user, "account.two_factor.disable", "failed")
			return
		}
		token, _ := c.Cookie(sessionCookie)
		err := deps.Auth.DisableTwoFactor(c.Request.Context(), user.ID, token, input.CurrentPassword, input.Code)
		if err != nil {
			status := http.StatusBadRequest
			if errors.Is(err, auth.ErrCurrentPassword) || errors.Is(err, auth.ErrInvalidTwoFactor) {
				status = http.StatusForbidden
			} else if errors.Is(err, auth.ErrTwoFactorStore) {
				status = http.StatusInternalServerError
			}
			failure(c, status, 11119, err.Error())
			recordAccountAudit(deps.Audit, c, user, "account.two_factor.disable", "failed")
			return
		}
		recordAccountAudit(deps.Audit, c, user, "account.two_factor.disable", "success")
		success(c, gin.H{})
	})
	account.PUT("/avatar", func(c *gin.Context) {
		user := currentUser(c)
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, auth.MaxAvatarBytes+(64<<10))
		file, err := c.FormFile("avatar")
		if err != nil || file.Size <= 0 || file.Size > auth.MaxAvatarBytes {
			failure(c, http.StatusBadRequest, 11106, "Avatar must be a WebP image no larger than 2 MB")
			recordAccountAudit(deps.Audit, c, user, "account.avatar.update", "failed")
			return
		}
		opened, err := file.Open()
		if err != nil {
			failure(c, http.StatusBadRequest, 11106, "Unable to read avatar")
			return
		}
		data, readErr := io.ReadAll(io.LimitReader(opened, auth.MaxAvatarBytes+1))
		_ = opened.Close()
		if readErr != nil || len(data) > auth.MaxAvatarBytes {
			failure(c, http.StatusBadRequest, 11106, "Avatar must be no larger than 2 MB")
			recordAccountAudit(deps.Audit, c, user, "account.avatar.update", "failed")
			return
		}
		updated, err := deps.Auth.UpdateAvatar(c.Request.Context(), user.ID, data)
		if err != nil {
			failure(c, http.StatusBadRequest, 11107, err.Error())
			recordAccountAudit(deps.Audit, c, user, "account.avatar.update", "failed")
			return
		}
		recordAccountAudit(deps.Audit, c, updated, "account.avatar.update", "success")
		success(c, updated)
	})
	account.GET("/avatar", func(c *gin.Context) {
		avatar, err := deps.Auth.Avatar(c.Request.Context(), currentUser(c).ID)
		if err != nil {
			if errors.Is(err, auth.ErrAvatarNotFound) {
				failure(c, http.StatusNotFound, 11108, "Avatar not found")
				return
			}
			failure(c, http.StatusInternalServerError, 11109, "Unable to read avatar")
			return
		}
		c.Header("ETag", avatar.ETag)
		c.Header("Cache-Control", "private, max-age=31536000, immutable")
		c.Header("X-Content-Type-Options", "nosniff")
		if c.GetHeader("If-None-Match") == avatar.ETag {
			c.Status(http.StatusNotModified)
			return
		}
		c.Data(http.StatusOK, avatar.MIME, avatar.Data)
	})
	account.DELETE("/avatar", func(c *gin.Context) {
		user := currentUser(c)
		updated, err := deps.Auth.DeleteAvatar(c.Request.Context(), user.ID)
		if err != nil {
			failure(c, http.StatusInternalServerError, 11110, "Unable to delete avatar")
			recordAccountAudit(deps.Audit, c, user, "account.avatar.delete", "failed")
			return
		}
		recordAccountAudit(deps.Audit, c, updated, "account.avatar.delete", "success")
		success(c, updated)
	})

	v1.GET("/health", func(c *gin.Context) { success(c, gin.H{"status": "ok", "control_plane": "available"}) })
	if deps.Nodes != nil {
		registerNodeRoutes(router, v1, deps)
		registerCleanupRoutes(v1, deps)
		if deps.Agents != nil {
			registerAgentRoutes(router, v1, deps)
		}
		registerFleetRoutes(v1, deps)
	}
	if deps.CD != nil {
		v1.GET("/cd/overview", requireAuth(deps.Auth), func(c *gin.Context) {
			value, err := deps.CD.Overview(c.Request.Context())
			if err != nil {
				failure(c, http.StatusInternalServerError, 17720, "Unable to read CD overview")
				return
			}
			success(c, value)
		})
	}
	v1.GET("/docker/info", requireAuth(deps.Auth), deprecatedDefaultNodeFor(deps, router), func(c *gin.Context) {
		ctx, cancel := context.WithTimeout(c.Request.Context(), 5*time.Second)
		defer cancel()
		info, err := deps.Engine.Info(ctx)
		if err != nil {
			failure(c, http.StatusServiceUnavailable, 10002, "Unable to read Docker information")
			return
		}
		success(c, info)
	})

	v1.POST("/webhooks/git/:hookID", func(c *gin.Context) {
		if deps.CD == nil {
			failure(c, http.StatusNotFound, 17501, "Webhook not found")
			return
		}
		body, err := io.ReadAll(io.LimitReader(c.Request.Body, (2<<20)+1))
		if err != nil || len(body) > 2<<20 {
			failure(c, http.StatusRequestEntityTooLarge, 17502, "Webhook payload is too large")
			return
		}
		row, err := deps.CD.HandleGitWebhook(c.Request.Context(), c.Param("hookID"), c.Request.Header, body)
		if errors.Is(err, cdService.ErrAutomationPaused) {
			success(c, gin.H{"ignored": true, "reason": err.Error()})
			return
		}
		if err != nil {
			status := http.StatusBadRequest
			if errors.Is(err, cdService.ErrWebhookNotFound) {
				status = http.StatusNotFound
			}
			if errors.Is(err, cdService.ErrWebhookSignature) {
				status = http.StatusUnauthorized
			}
			if errors.Is(err, cdService.ErrWebhookDuplicate) {
				status = http.StatusConflict
			}
			failure(c, status, 17503, err.Error())
			return
		}
		c.JSON(http.StatusAccepted, envelope{Code: 0, Message: "success", Data: row})
	})
	v1.GET("/overview", requireAuth(deps.Auth), deprecatedDefaultNodeFor(deps, router), func(c *gin.Context) {
		ctx, cancel := context.WithTimeout(c.Request.Context(), 5*time.Second)
		defer cancel()
		value, err := deps.Monitor.Overview(ctx)
		if err != nil {
			failure(c, http.StatusServiceUnavailable, 10003, "Unable to read host overview")
			return
		}
		success(c, value)
	})
	containers := v1.Group("/containers", requireAuth(deps.Auth), deprecatedDefaultNodeFor(deps, router))
	containers.GET("", func(c *gin.Context) {
		rows, err := deps.Containers.List(c.Request.Context())
		if err != nil {
			failure(c, http.StatusServiceUnavailable, 12001, "Unable to list containers")
			return
		}
		success(c, rows)
	})
	containers.GET("/metrics", func(c *gin.Context) {
		rows, err := deps.Containers.Metrics(c.Request.Context())
		if err != nil {
			failure(c, http.StatusServiceUnavailable, 12008, "Unable to read container metrics")
			return
		}
		success(c, rows)
	})
	containers.POST("/batch", func(c *gin.Context) {
		var input struct {
			IDs           []string `json:"ids" binding:"required"`
			Action        string   `json:"action" binding:"required"`
			RemoveVolumes bool     `json:"remove_volumes"`
			Force         bool     `json:"force"`
		}
		if c.ShouldBindJSON(&input) != nil || len(input.IDs) == 0 || len(input.IDs) > 100 {
			failure(c, http.StatusBadRequest, 12009, "Between 1 and 100 container IDs are required")
			return
		}
		allowed := map[string]bool{"start": true, "stop": true, "restart": true, "pause": true, "unpause": true, "kill": true, "remove": true}
		if !allowed[input.Action] {
			failure(c, http.StatusBadRequest, 12010, "Unsupported batch action")
			return
		}
		type batchResult struct {
			ID      string `json:"id"`
			Success bool   `json:"success"`
			Error   string `json:"error,omitempty"`
		}
		results := make([]batchResult, 0, len(input.IDs))
		for _, id := range input.IDs {
			id = strings.TrimSpace(id)
			if id == "" {
				results = append(results, batchResult{ID: id, Success: false})
				continue
			}
			if deps.Notifications != nil && (input.Action == "stop" || input.Action == "restart" || input.Action == "kill" || input.Action == "remove") {
				deps.Notifications.Expect("local", id)
			}
			var err error
			switch input.Action {
			case "start":
				err = deps.Containers.Start(c.Request.Context(), id)
			case "stop":
				err = deps.Containers.Stop(c.Request.Context(), id)
			case "restart":
				err = deps.Containers.Restart(c.Request.Context(), id)
			case "pause":
				err = deps.Containers.Pause(c.Request.Context(), id)
			case "unpause":
				err = deps.Containers.Unpause(c.Request.Context(), id)
			case "kill":
				err = deps.Containers.Kill(c.Request.Context(), id)
			case "remove":
				if input.Force {
					if remover, ok := deps.Containers.(containerdomain.ForceRemover); ok {
						err = remover.ForceRemove(c.Request.Context(), id, input.RemoveVolumes)
					} else {
						err = errors.New("Docker runtime does not support forced container removal")
					}
				} else {
					err = deps.Containers.Remove(c.Request.Context(), id, input.RemoveVolumes)
				}
			}
			result := "success"
			if err != nil {
				result = "failed"
			}
			auditAction := input.Action
			if input.Action == "remove" && input.Force {
				auditAction = "force_remove"
			}
			recordAudit(c, deps.Audit, "container."+auditAction, "container", id, result)
			row := batchResult{ID: id, Success: err == nil}
			if err != nil {
				row.Error = err.Error()
			}
			results = append(results, row)
		}
		success(c, gin.H{"action": input.Action, "results": results})
	})
	containers.GET("/:id", func(c *gin.Context) {
		row, err := deps.Containers.Get(c.Request.Context(), c.Param("id"))
		if err != nil {
			failure(c, http.StatusNotFound, 12002, "Container not found")
			return
		}
		success(c, row)
	})
	containers.POST("/:id/:action", func(c *gin.Context) {
		id, action := c.Param("id"), c.Param("action")
		if deps.Notifications != nil && (action == "stop" || action == "restart" || action == "kill") {
			deps.Notifications.Expect("local", id)
		}
		var err error
		switch action {
		case "start":
			err = deps.Containers.Start(c.Request.Context(), id)
		case "stop":
			err = deps.Containers.Stop(c.Request.Context(), id)
		case "restart":
			err = deps.Containers.Restart(c.Request.Context(), id)
		case "pause":
			err = deps.Containers.Pause(c.Request.Context(), id)
		case "unpause":
			err = deps.Containers.Unpause(c.Request.Context(), id)
		case "kill":
			err = deps.Containers.Kill(c.Request.Context(), id)
		default:
			failure(c, http.StatusNotFound, 12003, "Unknown container action")
			return
		}
		result := "success"
		if err != nil {
			result = "failed"
		}
		recordAudit(c, deps.Audit, "container."+action, "container", id, result)
		if err != nil {
			failure(c, http.StatusConflict, 12004, "Container action failed")
			return
		}
		success(c, gin.H{"id": id, "action": action})
	})
	containers.PATCH("/:id", func(c *gin.Context) {
		var input struct {
			Name string `json:"name" binding:"required"`
		}
		if c.ShouldBindJSON(&input) != nil || strings.TrimSpace(input.Name) == "" {
			failure(c, http.StatusBadRequest, 12005, "Container name is required")
			return
		}
		if err := deps.Containers.Rename(c.Request.Context(), c.Param("id"), strings.TrimSpace(input.Name)); err != nil {
			recordAudit(c, deps.Audit, "container.rename", "container", c.Param("id"), "failed")
			failure(c, http.StatusConflict, 12006, "Unable to rename container")
			return
		}
		recordAudit(c, deps.Audit, "container.rename", "container", c.Param("id"), "success")
		success(c, gin.H{"id": c.Param("id"), "name": strings.TrimSpace(input.Name)})
	})
	containers.DELETE("/:id", func(c *gin.Context) {
		if err := deps.Containers.Remove(c.Request.Context(), c.Param("id"), c.Query("remove_volumes") == "true"); err != nil {
			recordAudit(c, deps.Audit, "container.remove", "container", c.Param("id"), "failed")
			failure(c, http.StatusConflict, 12007, "Unable to remove container")
			return
		}
		recordAudit(c, deps.Audit, "container.remove", "container", c.Param("id"), "success")
		success(c, gin.H{"id": c.Param("id")})
	})
	images := v1.Group("/images", requireAuth(deps.Auth), deprecatedDefaultNodeFor(deps, router))
	images.GET("", func(c *gin.Context) {
		rows, err := deps.Images.List(c.Request.Context())
		if err != nil {
			failure(c, http.StatusServiceUnavailable, 13001, "Unable to list images")
			return
		}
		success(c, rows)
	})
	images.GET("/:id", func(c *gin.Context) {
		row, err := deps.Images.Get(c.Request.Context(), c.Param("id"))
		if err != nil {
			failure(c, http.StatusNotFound, 13002, "Image not found")
			return
		}
		success(c, row)
	})
	images.POST("/pull", func(c *gin.Context) {
		var input struct {
			Reference string `json:"reference" binding:"required"`
		}
		if c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 13003, "Image reference is required")
			return
		}
		row, err := deps.Images.Pull(input.Reference)
		if err != nil {
			failure(c, http.StatusInternalServerError, 13004, "Unable to start image pull")
			return
		}
		recordAudit(c, deps.Audit, "image.pull", "image", input.Reference, "success")
		c.JSON(http.StatusAccepted, envelope{Code: 0, Message: "success", Data: row})
	})
	images.POST("/:id/tag", func(c *gin.Context) {
		var input struct {
			Reference string `json:"reference" binding:"required"`
		}
		if c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 13003, "Image reference is required")
			return
		}
		if err := deps.Images.Tag(c.Request.Context(), c.Param("id"), input.Reference); err != nil {
			failure(c, http.StatusConflict, 13005, "Unable to tag image")
			return
		}
		recordAudit(c, deps.Audit, "image.tag", "image", input.Reference, "success")
		success(c, gin.H{"reference": input.Reference})
	})
	images.DELETE("/:id", func(c *gin.Context) {
		err := deps.Images.Remove(c.Request.Context(), c.Param("id"), c.Query("force") == "true")
		result := "success"
		if err != nil {
			result = "failed"
		}
		recordAudit(c, deps.Audit, "image.remove", "image", c.Param("id"), result)
		if err != nil {
			failure(c, http.StatusConflict, 13006, "Unable to remove image")
			return
		}
		success(c, gin.H{"id": c.Param("id")})
	})
	networks := v1.Group("/networks", requireAuth(deps.Auth), deprecatedDefaultNodeFor(deps, router))
	networks.GET("", func(c *gin.Context) {
		rows, err := deps.Networks.ListNetworks(c.Request.Context())
		if err != nil {
			failure(c, http.StatusServiceUnavailable, 14001, "Unable to list networks")
			return
		}
		success(c, rows)
	})
	networks.GET("/:id", func(c *gin.Context) {
		row, err := deps.Networks.InspectNetwork(c.Request.Context(), c.Param("id"))
		if err != nil {
			failure(c, http.StatusNotFound, 14002, "Network not found")
			return
		}
		success(c, row)
	})
	networks.POST("", func(c *gin.Context) {
		var input networkService.CreateRequest
		if c.ShouldBindJSON(&input) != nil || strings.TrimSpace(input.Name) == "" {
			failure(c, http.StatusBadRequest, 14003, "Network name is required")
			return
		}
		row, err := deps.Networks.CreateNetwork(c.Request.Context(), input)
		if err != nil {
			failure(c, http.StatusConflict, 14004, "Unable to create network")
			return
		}
		recordAudit(c, deps.Audit, "network.create", "network", row.Name, "success")
		c.JSON(http.StatusCreated, envelope{Code: 0, Message: "success", Data: row})
	})
	networks.DELETE("/:id", func(c *gin.Context) {
		if c.Query("confirm") != "true" {
			failure(c, http.StatusBadRequest, 14005, "Network deletion must be confirmed")
			return
		}
		err := deps.Networks.RemoveNetwork(c.Request.Context(), c.Param("id"))
		result := "success"
		if err != nil {
			result = "failed"
		}
		recordAudit(c, deps.Audit, "network.remove", "network", c.Param("id"), result)
		if err != nil {
			failure(c, http.StatusConflict, 14006, "Unable to remove network")
			return
		}
		success(c, gin.H{"id": c.Param("id")})
	})
	volumes := v1.Group("/volumes", requireAuth(deps.Auth), deprecatedDefaultNodeFor(deps, router))
	volumes.GET("", func(c *gin.Context) {
		rows, err := deps.Volumes.ListVolumes(c.Request.Context())
		if err != nil {
			failure(c, http.StatusServiceUnavailable, 15001, "Unable to list volumes")
			return
		}
		success(c, rows)
	})
	volumes.GET("/:id", func(c *gin.Context) {
		row, err := deps.Volumes.InspectVolume(c.Request.Context(), c.Param("id"))
		if err != nil {
			failure(c, http.StatusNotFound, 15002, "Volume not found")
			return
		}
		success(c, row)
	})
	volumes.POST("", func(c *gin.Context) {
		var input volumeService.CreateRequest
		if c.ShouldBindJSON(&input) != nil || strings.TrimSpace(input.Name) == "" {
			failure(c, http.StatusBadRequest, 15003, "Volume name is required")
			return
		}
		row, err := deps.Volumes.CreateVolume(c.Request.Context(), input)
		if err != nil {
			failure(c, http.StatusConflict, 15004, "Unable to create volume")
			return
		}
		recordAudit(c, deps.Audit, "volume.create", "volume", row.Name, "success")
		c.JSON(http.StatusCreated, envelope{Code: 0, Message: "success", Data: row})
	})
	volumes.DELETE("/:id", func(c *gin.Context) {
		if c.Query("confirm") != c.Param("id") {
			failure(c, http.StatusBadRequest, 15005, "Type the volume name to confirm permanent data loss")
			return
		}
		err := deps.Volumes.RemoveVolume(c.Request.Context(), c.Param("id"))
		result := "success"
		if err != nil {
			result = "failed"
		}
		recordAudit(c, deps.Audit, "volume.remove", "volume", c.Param("id"), result)
		if err != nil {
			message := "Unable to remove volume"
			if err == volumeService.ErrInUse {
				message = "Volume is used by a container"
			}
			failure(c, http.StatusConflict, 15006, message)
			return
		}
		success(c, gin.H{"id": c.Param("id")})
	})
	gitCredentials := v1.Group("/credentials/git", requireAuth(deps.Auth))
	gitCredentials.GET("", func(c *gin.Context) {
		rows, err := deps.GitCredentials.List(c.Request.Context())
		if err != nil {
			failure(c, http.StatusInternalServerError, 17601, "Unable to list Git credentials")
			return
		}
		success(c, rows)
	})
	gitCredentials.POST("", func(c *gin.Context) {
		var input gitService.CredentialInput
		if c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 17602, "Invalid Git credential")
			return
		}
		row, err := deps.GitCredentials.Create(c.Request.Context(), input)
		if err != nil {
			failure(c, http.StatusUnprocessableEntity, 17603, err.Error())
			return
		}
		recordAudit(c, deps.Audit, "git.credential.create", "git_credential", row.Name, "success")
		c.JSON(http.StatusCreated, envelope{Code: 0, Message: "success", Data: row})
	})
	gitCredentials.POST("/node-grants", func(c *gin.Context) {
		var input struct {
			Grants []gitService.GitNodeGrant `json:"grants"`
		}
		if c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 17607, "Invalid Git node grants")
			return
		}
		if err := deps.GitCredentials.GrantNodes(c.Request.Context(), input.Grants); err != nil {
			failure(c, http.StatusUnprocessableEntity, 17608, err.Error())
			return
		}
		for _, grant := range input.Grants {
			recordAudit(c, deps.Audit, "git.credential.grant", "git_credential", strconv.FormatUint(uint64(grant.CredentialID), 10), "success")
		}
		success(c, gin.H{})
	})
	gitCredentials.PUT("/:id", func(c *gin.Context) {
		id, err := strconv.ParseUint(c.Param("id"), 10, 64)
		if err != nil {
			failure(c, http.StatusBadRequest, 17604, "Invalid credential ID")
			return
		}
		var input gitService.CredentialInput
		if c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 17602, "Invalid Git credential")
			return
		}
		row, err := deps.GitCredentials.Update(c.Request.Context(), uint(id), input)
		if err != nil {
			failure(c, http.StatusUnprocessableEntity, 17605, err.Error())
			return
		}
		recordAudit(c, deps.Audit, "git.credential.update", "git_credential", row.Name, "success")
		success(c, row)
	})
	gitCredentials.DELETE("/:id", func(c *gin.Context) {
		id, err := strconv.ParseUint(c.Param("id"), 10, 64)
		if err != nil {
			failure(c, http.StatusBadRequest, 17604, "Invalid credential ID")
			return
		}
		if err := deps.GitCredentials.Delete(c.Request.Context(), uint(id)); err != nil {
			failure(c, http.StatusConflict, 17606, err.Error())
			return
		}
		recordAudit(c, deps.Audit, "git.credential.remove", "git_credential", c.Param("id"), "success")
		success(c, gin.H{"id": id})
	})
	registryCredentials := v1.Group("/credentials/registries", requireAuth(deps.Auth))
	registryCredentials.GET("", func(c *gin.Context) {
		rows, err := deps.RegistryCredentials.List(c.Request.Context())
		if err != nil {
			failure(c, http.StatusInternalServerError, 17801, "Unable to list registry credentials")
			return
		}
		success(c, rows)
	})
	registryCredentials.POST("", func(c *gin.Context) {
		var input credentialService.RegistryInput
		if c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 17802, "Invalid registry credential")
			return
		}
		row, err := deps.RegistryCredentials.Create(c.Request.Context(), input)
		if err != nil {
			failure(c, http.StatusUnprocessableEntity, 17803, err.Error())
			return
		}
		recordAudit(c, deps.Audit, "registry.credential.create", "registry_credential", row.Name, "success")
		c.JSON(http.StatusCreated, envelope{Code: 0, Message: "success", Data: row})
	})
	registryCredentials.POST("/node-grants", func(c *gin.Context) {
		var input struct {
			Grants []credentialService.RegistryNodeGrant `json:"grants"`
		}
		if c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 17807, "Invalid registry node grants")
			return
		}
		if err := deps.RegistryCredentials.GrantNodes(c.Request.Context(), input.Grants); err != nil {
			failure(c, http.StatusUnprocessableEntity, 17808, err.Error())
			return
		}
		for _, grant := range input.Grants {
			recordAudit(c, deps.Audit, "registry.credential.grant", "registry_credential", strconv.FormatUint(uint64(grant.CredentialID), 10), "success")
		}
		success(c, gin.H{})
	})
	registryCredentials.PUT("/:id", func(c *gin.Context) {
		id, err := strconv.ParseUint(c.Param("id"), 10, 64)
		if err != nil {
			failure(c, http.StatusBadRequest, 17804, "Invalid credential ID")
			return
		}
		var input credentialService.RegistryInput
		if c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 17802, "Invalid registry credential")
			return
		}
		row, err := deps.RegistryCredentials.Update(c.Request.Context(), uint(id), input)
		if err != nil {
			failure(c, http.StatusUnprocessableEntity, 17805, err.Error())
			return
		}
		recordAudit(c, deps.Audit, "registry.credential.update", "registry_credential", row.Name, "success")
		success(c, row)
	})
	registryCredentials.DELETE("/:id", func(c *gin.Context) {
		id, err := strconv.ParseUint(c.Param("id"), 10, 64)
		if err != nil {
			failure(c, http.StatusBadRequest, 17804, "Invalid credential ID")
			return
		}
		if err := deps.RegistryCredentials.Delete(c.Request.Context(), uint(id)); err != nil {
			failure(c, http.StatusConflict, 17806, err.Error())
			return
		}
		recordAudit(c, deps.Audit, "registry.credential.remove", "registry_credential", c.Param("id"), "success")
		success(c, gin.H{"id": id})
	})

	v1.GET("/delivery-records/by-task/:taskID", requireAuth(deps.Auth), func(c *gin.Context) {
		id := c.Param("taskID")
		if id == "" || len(id) > 64 || strings.ContainsAny(id, "\x00\r\n") {
			failure(c, http.StatusBadRequest, 17705, "Invalid task identifier")
			return
		}
		if deps.CD == nil {
			failure(c, http.StatusServiceUnavailable, 17706, "Delivery records unavailable")
			return
		}
		records, err := deps.CD.ListHistory(c.Request.Context(), cdService.HistoryQuery{TaskID: id, Page: 1, PageSize: 20})
		if err != nil {
			failure(c, http.StatusInternalServerError, 17706, "Delivery records unavailable")
			return
		}
		releases, err := deps.CD.ReleasesForTask(c.Request.Context(), id)
		if err != nil {
			failure(c, http.StatusInternalServerError, 17706, "Delivery records unavailable")
			return
		}
		success(c, gin.H{"records": records, "releases": releases})
	})
	v1.GET("/delivery-records", requireAuth(deps.Auth), func(c *gin.Context) {
		page, pageErr := strconv.Atoi(c.DefaultQuery("page", "1"))
		size, sizeErr := strconv.Atoi(c.DefaultQuery("page_size", "20"))
		source, operation, status := c.Query("source"), c.Query("operation"), c.Query("status")
		if pageErr != nil || sizeErr != nil || page < 1 || page > 1_000_000 || size < 1 || size > 100 || len(c.Query("search")) > 256 || len(c.Query("task_id")) > 64 || strings.ContainsAny(c.Query("task_id"), "\x00\r\n") ||
			(source != "" && source != "continuous_delivery" && source != "project_cd") ||
			!slices.Contains([]string{"", "check", "deploy", "retry", "manual_rollback", "auto_rollback", "rollback_failed", "start", "stop", "restart", "detach"}, operation) ||
			!slices.Contains([]string{"", "pending", "running", "validating", "pulling", "deploying", "verifying", "succeeded", "failed", "partial_failed", "interrupted", "rolling_back", "rolled_back", "rollback_failed", "canceled"}, status) {
			failure(c, http.StatusBadRequest, 17705, "Invalid delivery record filters or pagination")
			return
		}
		if deps.CD == nil {
			failure(c, http.StatusServiceUnavailable, 17706, "Delivery records unavailable")
			return
		}
		rows, err := deps.CD.ListHistory(c.Request.Context(), cdService.HistoryQuery{Source: source, Operation: operation, Status: status, Search: c.Query("search"), TaskID: c.Query("task_id"), Page: page, PageSize: size})
		if err != nil {
			failure(c, http.StatusInternalServerError, 17706, "Delivery records unavailable")
			return
		}
		success(c, rows)
	})
	delivery := v1.Group("/delivery-projects", requireAuth(deps.Auth))
	registerBatchReleasePlans(delivery, deps)
	testGitConnection := func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		var input cdService.ConnectionInput
		if c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 17714, "Invalid Git connection configuration")
			return
		}
		result, err := deps.CD.TestConnection(c.Request.Context(), c.Param("name"), input)
		if err != nil {
			recordAudit(c, deps.Audit, "cd.test_connection", "delivery_project", c.Param("name"), "failure")
			failure(c, http.StatusUnprocessableEntity, 17715, err.Error())
			return
		}
		recordAudit(c, deps.Audit, "cd.test_connection", "delivery_project", c.Param("name"), "success")
		success(c, result)
	}
	delivery.POST("/test-connection", testGitConnection)
	delivery.POST("/:name/test-connection", testGitConnection)
	delivery.GET("", func(c *gin.Context) {
		rows, err := deps.CD.ListProjects(c.Request.Context())
		if err != nil {
			failure(c, http.StatusInternalServerError, 17711, "Unable to list delivery projects")
			return
		}
		success(c, rows)
	})
	delivery.POST("", func(c *gin.Context) {
		var input struct {
			Name          string                    `json:"name" binding:"required"`
			NodeIDs       []string                  `json:"node_ids"`
			Configuration *cdService.ConfigureInput `json:"configuration"`
		}
		if c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 17712, "Project name is required")
			return
		}
		var row cdService.Project
		var configuration *cdService.Configuration
		var err error
		if input.Configuration != nil {
			if input.Configuration.NodeIDs == nil {
				input.Configuration.NodeIDs = input.NodeIDs
			}
			var saved cdService.Configuration
			row, saved, err = deps.CD.CreateConfiguredProject(c.Request.Context(), input.Name, *input.Configuration)
			configuration = &saved
		} else {
			if len(input.NodeIDs) == 0 {
				input.NodeIDs = []string{"local"}
			}
			row, err = deps.CD.CreateProjectOnNodes(c.Request.Context(), input.Name, input.NodeIDs)
		}
		if err != nil {
			failure(c, http.StatusConflict, 17713, err.Error())
			return
		}
		recordAudit(c, deps.Audit, "cd.project.create", "delivery_project", input.Name, "success")
		if input.Configuration != nil {
			recordAudit(c, deps.Audit, "cd.configure", "delivery_project", input.Name, "success")
			if input.Configuration.Repository.Authentication.Source == gitService.CredentialSourceProject {
				recordAudit(c, deps.Audit, "git.project_credential.update", "delivery_project", input.Name, "success")
				if input.Configuration.Repository.Authentication.SaveToCenter && input.Configuration.Repository.Authentication.Credential != nil {
					recordAudit(c, deps.Audit, "git.credential.create", "git_credential", input.Configuration.Repository.Authentication.Credential.Name, "success")
				}
			}
		}
		c.JSON(http.StatusCreated, envelope{Code: 0, Message: "success", Data: struct {
			cdService.Project
			Configuration *cdService.Configuration `json:"configuration,omitempty"`
		}{row, configuration}})
	})
	delivery.GET("/:name", func(c *gin.Context) {
		row, err := deps.CD.GetProject(c.Request.Context(), c.Param("name"))
		if err != nil {
			failure(c, http.StatusNotFound, 17701, "Delivery project not found")
			return
		}
		success(c, row)
	})
	delivery.DELETE("/:name", func(c *gin.Context) {
		if c.Query("confirm") != c.Param("name") {
			failure(c, http.StatusBadRequest, 17714, "Type the project name to confirm removal")
			return
		}
		force := c.Query("force") == "true"
		preserveVolumes := c.Query("preserve_volumes") == "true"
		if err := deps.CD.RemoveProject(c.Request.Context(), c.Param("name"), force, preserveVolumes); err != nil {
			failure(c, http.StatusConflict, 17715, err.Error())
			return
		}
		action := "cd.project.remove"
		if force {
			action = "cd.project.force_remove"
		}
		recordAudit(c, deps.Audit, action, "delivery_project", c.Param("name"), "success")
		success(c, gin.H{"name": c.Param("name")})
	})

	compose := v1.Group("/compose", requireAuth(deps.Auth), deprecatedDefaultNodeFor(deps, router))
	validateComposePolicy := func(c *gin.Context, content string) bool {
		confirmed := strings.EqualFold(strings.TrimSpace(c.GetHeader(composeService.DockerSocketConfirmationHeader)), "true")
		if err := composeService.ValidateComposeBindMounts(content, false, confirmed); err != nil {
			failure(c, http.StatusUnprocessableEntity, 18024, err.Error())
			return false
		}
		return true
	}
	compose.GET("", func(c *gin.Context) {
		rows, err := deps.Compose.List(c.Request.Context())
		if err != nil {
			failure(c, http.StatusInternalServerError, 18001, "Unable to list Compose projects")
			return
		}
		success(c, rows)
	})
	compose.GET("/:name", func(c *gin.Context) {
		row, err := deps.Compose.Get(c.Request.Context(), c.Param("name"))
		if err != nil {
			failure(c, http.StatusNotFound, 18002, "Compose project not found")
			return
		}
		success(c, row)
	})
	compose.GET("/:name/services", func(c *gin.Context) {
		rows, err := deps.Compose.Services(c.Request.Context(), c.Param("name"))
		if err != nil {
			failure(c, http.StatusNotFound, 18011, "Unable to list Compose services")
			return
		}
		success(c, rows)
	})
	compose.GET("/:name/logs", func(c *gin.Context) {
		tail, ok := requestedLogTail(c)
		if !ok {
			return
		}
		value, err := deps.Compose.Logs(c.Request.Context(), c.Param("name"), tail)
		if err != nil {
			failure(c, http.StatusConflict, 18012, value)
			return
		}
		success(c, gin.H{"logs": value})
	})
	compose.POST("", func(c *gin.Context) {
		var input struct {
			Name        string `json:"name" binding:"required"`
			Compose     string `json:"compose" binding:"required"`
			Environment string `json:"environment"`
		}
		if c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 18003, "Project name and Compose YAML are required")
			return
		}
		if !validateComposePolicy(c, input.Compose) {
			return
		}
		row, err := deps.Compose.Create(c.Request.Context(), input.Name, input.Compose, input.Environment)
		if err != nil {
			failure(c, http.StatusConflict, 18004, err.Error())
			return
		}
		recordAudit(c, deps.Audit, "compose.create", "compose", row.Name, "success")
		c.JSON(http.StatusCreated, envelope{Code: 0, Message: "success", Data: row})
	})
	compose.POST("/:name/takeover/preview", func(c *gin.Context) {
		draft, err := deps.Compose.BuildTakeoverDraft(c.Request.Context(), c.Param("name"))
		if err != nil {
			failure(c, http.StatusConflict, 18015, err.Error())
			return
		}
		success(c, draft)
	})
	compose.POST("/:name/takeover/render", func(c *gin.Context) {
		var input struct {
			Fingerprint string                             `json:"fingerprint"`
			Choices     []composeService.EnvironmentChoice `json:"choices"`
		}
		if c.ShouldBindJSON(&input) != nil || input.Fingerprint == "" {
			failure(c, http.StatusBadRequest, 18016, "Takeover fingerprint is required")
			return
		}
		draft, err := deps.Compose.RenderTakeoverDraft(c.Request.Context(), c.Param("name"), input.Fingerprint, input.Choices)
		if err != nil {
			failure(c, http.StatusConflict, 18017, err.Error())
			return
		}
		success(c, draft)
	})
	compose.POST("/:name/takeover/validate", func(c *gin.Context) {
		var input struct {
			Compose     string `json:"compose"`
			Environment string `json:"environment"`
		}
		if c.ShouldBindJSON(&input) != nil || input.Compose == "" {
			failure(c, http.StatusBadRequest, 18020, "Compose YAML is required")
			return
		}
		if !validateComposePolicy(c, input.Compose) {
			return
		}
		if err := deps.Compose.ValidateDraft(c.Request.Context(), input.Compose, input.Environment); err != nil {
			failure(c, http.StatusUnprocessableEntity, 18021, err.Error())
			return
		}
		success(c, gin.H{"valid": true})
	})
	compose.POST("/:name/cleanup", func(c *gin.Context) {
		var input struct {
			ConfirmationName string `json:"confirmation_name"`
			RemoveVolumes    bool   `json:"remove_volumes"`
		}
		if c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 18022, "A cleanup confirmation is required")
			return
		}
		row, err := deps.Compose.CleanupExternalProject(c.Request.Context(), c.Param("name"), input.ConfirmationName, input.RemoveVolumes)
		if err != nil {
			failure(c, http.StatusConflict, 18023, err.Error())
			return
		}
		action := "project.cleanup"
		if input.RemoveVolumes {
			action = "project.cleanup_with_volumes"
		}
		recordAudit(c, deps.Audit, action, "project", c.Param("name"), "success")
		c.JSON(http.StatusAccepted, envelope{Code: 0, Message: "success", Data: row})
	})
	compose.POST("/:name/takeover", func(c *gin.Context) {
		var input composeService.TakeoverInput
		if c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 18018, "Invalid Project takeover request")
			return
		}
		if !validateComposePolicy(c, input.Compose) {
			return
		}
		row, err := deps.Compose.Takeover(c.Request.Context(), c.Param("name"), input)
		if err != nil {
			failure(c, http.StatusConflict, 18019, err.Error())
			return
		}
		recordAudit(c, deps.Audit, "project.takeover", "project", c.Param("name"), "success")
		c.JSON(http.StatusCreated, envelope{Code: 0, Message: "success", Data: row})
	})
	compose.POST("/batch", func(c *gin.Context) {
		var input struct {
			Names  []string `json:"names" binding:"required"`
			Action string   `json:"action" binding:"required"`
		}
		if c.ShouldBindJSON(&input) != nil || len(input.Names) == 0 || len(input.Names) > 100 {
			failure(c, http.StatusBadRequest, 18013, "Between 1 and 100 Compose project names are required")
			return
		}
		allowed := map[string]bool{"up": true, "start": true, "stop": true, "restart": true, "update": true, "down": true}
		if !allowed[input.Action] {
			failure(c, http.StatusBadRequest, 18014, "Unsupported Compose batch action")
			return
		}
		results := deps.Compose.BatchAction(c.Request.Context(), input.Names, input.Action)
		for _, result := range results {
			value := "failed"
			if result.Success {
				value = "success"
			}
			recordAudit(c, deps.Audit, "compose."+input.Action, "compose", result.Name, value)
		}
		success(c, gin.H{"action": input.Action, "results": results})
	})
	compose.PUT("/:name", func(c *gin.Context) {
		var input struct {
			Compose          string `json:"compose" binding:"required"`
			Environment      string `json:"environment"`
			ExpectedRevision string `json:"expected_revision"`
		}
		if c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 18003, "Compose YAML is required")
			return
		}
		if !validateComposePolicy(c, input.Compose) {
			return
		}
		row, err := deps.Compose.SaveWithRevision(c.Request.Context(), c.Param("name"), input.Compose, input.Environment, input.ExpectedRevision)
		if err != nil {
			failure(c, http.StatusConflict, 18005, err.Error())
			return
		}
		recordAudit(c, deps.Audit, "compose.save", "compose", c.Param("name"), "success")
		success(c, row)
	})
	compose.DELETE("/:name", func(c *gin.Context) {
		if c.Query("confirm") != c.Param("name") {
			failure(c, http.StatusBadRequest, 18009, "Type the project name to confirm removal")
			return
		}
		force := c.Query("force") == "true"
		preserveVolumes := c.Query("preserve_volumes") == "true"
		var err error
		if force {
			err = deps.Compose.ForceRemove(c.Request.Context(), c.Param("name"), preserveVolumes)
		} else {
			err = deps.Compose.Remove(c.Request.Context(), c.Param("name"))
		}
		if err != nil {
			failure(c, http.StatusConflict, 18010, "Unable to remove Compose project")
			return
		}
		action := "compose.remove"
		if force {
			action = "compose.force_remove"
			if preserveVolumes {
				action = "compose.force_remove_keep_volumes"
			}
		}
		recordAudit(c, deps.Audit, action, "compose", c.Param("name"), "success")
		success(c, gin.H{"name": c.Param("name")})
	})
	compose.POST("/:name/validate", func(c *gin.Context) {
		var input struct {
			Compose     string `json:"compose" binding:"required"`
			Environment string `json:"environment"`
		}
		if c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 18003, "Compose YAML is required")
			return
		}
		if !validateComposePolicy(c, input.Compose) {
			return
		}
		if err := deps.Compose.Validate(c.Request.Context(), c.Param("name"), input.Compose, input.Environment); err != nil {
			failure(c, http.StatusUnprocessableEntity, 18006, err.Error())
			return
		}
		success(c, gin.H{"valid": true})
	})
	delivery.GET("/:name/configuration", func(c *gin.Context) {
		configuration, err := deps.CD.GetConfiguration(c.Request.Context(), c.Param("name"))
		if err != nil {
			failure(c, http.StatusNotFound, 17701, "Delivery project not found")
			return
		}
		success(c, configuration)
	})
	delivery.GET("/:name/preview", func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		preview, err := deps.CD.Preview(c.Request.Context(), c.Param("name"), c.Query("node_id"))
		if err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				failure(c, http.StatusNotFound, 17719, "Delivery configuration preview is not available yet")
				return
			}
			failure(c, http.StatusUnprocessableEntity, 17720, err.Error())
			return
		}
		success(c, preview)
	})
	delivery.GET("/:name/environment", func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		values, err := deps.CD.GetEnvironmentValues(c.Request.Context(), c.Param("name"))
		if err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				failure(c, http.StatusNotFound, 17701, "Delivery project not found")
			} else {
				failure(c, http.StatusInternalServerError, 17718, "Unable to read delivery environment")
			}
			return
		}
		recordAudit(c, deps.Audit, "cd.environment.read", "delivery_project", c.Param("name"), "success")
		success(c, values)
	})
	delivery.PUT("/:name/configuration", func(c *gin.Context) {
		var input cdService.ConfigureInput
		if c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 17702, "Invalid CD configuration")
			return
		}
		configuration, err := deps.CD.Configure(c.Request.Context(), c.Param("name"), input)
		if err != nil {
			if taskCenterFailure(c, err) {
				return
			}
			failure(c, http.StatusUnprocessableEntity, 17703, err.Error())
			return
		}
		recordAudit(c, deps.Audit, "cd.configure", "delivery_project", c.Param("name"), "success")
		if input.Repository.Authentication.Source == gitService.CredentialSourceProject {
			recordAudit(c, deps.Audit, "git.project_credential.update", "delivery_project", c.Param("name"), "success")
			if input.Repository.Authentication.SaveToCenter && input.Repository.Authentication.Credential != nil {
				recordAudit(c, deps.Audit, "git.credential.create", "git_credential", input.Repository.Authentication.Credential.Name, "success")
			}
		}
		success(c, configuration)
	})
	delivery.PUT("/:name/automation", func(c *gin.Context) {
		var input struct {
			Enabled         *bool   `json:"enabled" binding:"required"`
			ExpectedVersion *uint64 `json:"expected_automation_version"`
		}
		if c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 17716, "Automation enabled must be a boolean")
			return
		}
		expected := []uint64{}
		if input.ExpectedVersion != nil {
			expected = append(expected, *input.ExpectedVersion)
		}
		project, err := deps.CD.SetAutomation(c.Request.Context(), c.Param("name"), *input.Enabled, expected...)
		if err != nil {
			if taskCenterFailure(c, err) {
				return
			}
			if errors.Is(err, gorm.ErrRecordNotFound) {
				failure(c, http.StatusNotFound, 17701, "Delivery project not found")
			} else {
				failure(c, http.StatusInternalServerError, 17717, "Unable to update delivery automation")
			}
			return
		}
		action := "cd.automation.pause"
		if *input.Enabled {
			action = "cd.automation.resume"
		}
		recordAudit(c, deps.Audit, action, "delivery_project", c.Param("name"), "success")
		success(c, project)
	})
	delivery.POST("/:name/sync", func(c *gin.Context) {
		row, err := deps.CD.Sync(c.Request.Context(), c.Param("name"), "manual", requestActor(c))
		if err != nil {
			failure(c, http.StatusConflict, 17704, err.Error())
			return
		}
		c.JSON(http.StatusAccepted, envelope{Code: 0, Message: "success", Data: row})
	})
	delivery.GET("/:name/drift", func(c *gin.Context) {
		drift, err := deps.CD.Drift(c.Request.Context(), c.Param("name"))
		if err != nil {
			failure(c, http.StatusNotFound, 17701, "Delivery project not found")
			return
		}
		success(c, drift)
	})
	delivery.GET("/:name/records", func(c *gin.Context) {
		page, pageErr := strconv.Atoi(c.DefaultQuery("page", "1"))
		size, sizeErr := strconv.Atoi(c.DefaultQuery("page_size", "20"))
		releaseID, releaseErr := strconv.ParseUint(c.DefaultQuery("release_id", "0"), 10, 64)
		if pageErr != nil || sizeErr != nil || releaseErr != nil || page < 1 || size < 1 || size > 100 {
			failure(c, http.StatusBadRequest, 17705, "Invalid record pagination")
			return
		}
		rows, err := deps.CD.ListRecords(c.Request.Context(), c.Param("name"), cdService.RecordQuery{ReleaseID: uint(releaseID), Operation: c.Query("operation"), Status: c.Query("status"), Page: page, PageSize: size})
		if err != nil {
			failure(c, http.StatusNotFound, 17706, "Delivery records unavailable")
			return
		}
		success(c, rows)
	})
	delivery.GET("/:name/records/:recordID", func(c *gin.Context) {
		id, err := strconv.ParseUint(c.Param("recordID"), 10, 64)
		if err != nil || id == 0 {
			failure(c, http.StatusBadRequest, 17705, "Invalid record ID")
			return
		}
		row, err := deps.CD.GetRecord(c.Request.Context(), c.Param("name"), uint(id))
		if err != nil {
			failure(c, http.StatusNotFound, 17706, "Delivery record not found")
			return
		}
		success(c, row)
	})
	delivery.GET("/:name/records/:recordID/environment", func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		id, err := strconv.ParseUint(c.Param("recordID"), 10, 64)
		if err != nil || id == 0 {
			failure(c, http.StatusBadRequest, 17705, "Invalid record ID")
			return
		}
		values, err := deps.CD.RecordEnvironmentValues(c.Request.Context(), c.Param("name"), uint(id))
		if err != nil {
			failure(c, http.StatusNotFound, 17706, "Delivery record not found")
			return
		}
		recordAudit(c, deps.Audit, "cd.record.environment.read", "delivery_project", c.Param("name"), "success")
		success(c, values)
	})
	delivery.GET("/:name/releases", func(c *gin.Context) {
		rows, err := deps.CD.ListReleases(c.Request.Context(), c.Param("name"))
		if err != nil {
			failure(c, http.StatusNotFound, 17701, "Delivery project not found")
			return
		}
		success(c, rows)
	})
	delivery.GET("/:name/releases/:releaseID", func(c *gin.Context) {
		id, err := strconv.ParseUint(c.Param("releaseID"), 10, 64)
		if err != nil {
			failure(c, http.StatusBadRequest, 17705, "Invalid release ID")
			return
		}
		row, err := deps.CD.GetRelease(c.Request.Context(), c.Param("name"), uint(id))
		if err != nil {
			failure(c, http.StatusNotFound, 17706, "Release not found")
			return
		}
		success(c, row)
	})
	delivery.POST("/:name/releases/:releaseID/deploy", func(c *gin.Context) {
		id, err := strconv.ParseUint(c.Param("releaseID"), 10, 64)
		if err != nil {
			failure(c, http.StatusBadRequest, 17705, "Invalid release ID")
			return
		}
		row, err := deps.CD.Deploy(c.Request.Context(), c.Param("name"), uint(id), requestActor(c))
		if err != nil {
			failure(c, http.StatusConflict, 17707, err.Error())
			return
		}
		c.JSON(http.StatusAccepted, envelope{Code: 0, Message: "success", Data: row})
	})
	delivery.POST("/:name/releases/:releaseID/reject", func(c *gin.Context) {
		id, err := strconv.ParseUint(c.Param("releaseID"), 10, 64)
		if err != nil {
			failure(c, http.StatusBadRequest, 17705, "Invalid release ID")
			return
		}
		row, err := deps.CD.Reject(c.Request.Context(), c.Param("name"), uint(id), requestActor(c))
		if err != nil {
			failure(c, http.StatusConflict, 17710, err.Error())
			return
		}
		success(c, row)
	})
	delivery.POST("/:name/releases/:releaseID/rollback", func(c *gin.Context) {
		id, err := strconv.ParseUint(c.Param("releaseID"), 10, 64)
		if err != nil {
			failure(c, http.StatusBadRequest, 17705, "Invalid release ID")
			return
		}
		var input struct {
			RecordID uint     `json:"record_id"`
			NodeIDs  []string `json:"node_ids"`
		}
		if c.ShouldBindJSON(&input) != nil || input.RecordID == 0 {
			failure(c, http.StatusBadRequest, 17705, "A configuration record is required")
			return
		}
		row, err := deps.CD.Rollback(c.Request.Context(), c.Param("name"), uint(id), input.RecordID, input.NodeIDs, requestActor(c))
		if err != nil {
			failure(c, http.StatusConflict, 17708, err.Error())
			return
		}
		c.JSON(http.StatusAccepted, envelope{Code: 0, Message: "success", Data: row})
	})
	delivery.POST("/:name/releases/:releaseID/remediations/retry-failed", func(c *gin.Context) {
		id, err := strconv.ParseUint(c.Param("releaseID"), 10, 64)
		if err != nil {
			failure(c, http.StatusBadRequest, 17705, "Invalid release ID")
			return
		}
		var input struct {
			SourceRecordID uint `json:"source_record_id"`
		}
		if c.ShouldBindJSON(&input) != nil || input.SourceRecordID == 0 {
			failure(c, http.StatusBadRequest, 17705, "A failure record is required")
			return
		}
		row, err := deps.CD.RetryFailedNodes(c.Request.Context(), c.Param("name"), uint(id), input.SourceRecordID, requestActor(c))
		if err != nil {
			failure(c, http.StatusConflict, 17716, err.Error())
			return
		}
		c.JSON(http.StatusAccepted, envelope{Code: 0, Message: "success", Data: row})
	})
	delivery.POST("/:name/releases/:releaseID/remediations/rollback-failed", func(c *gin.Context) {
		id, err := strconv.ParseUint(c.Param("releaseID"), 10, 64)
		if err != nil {
			failure(c, http.StatusBadRequest, 17705, "Invalid release ID")
			return
		}
		var input struct {
			SourceRecordID uint `json:"source_record_id"`
		}
		if c.ShouldBindJSON(&input) != nil || input.SourceRecordID == 0 {
			failure(c, http.StatusBadRequest, 17705, "A failure record is required")
			return
		}
		row, err := deps.CD.RollbackFailedNodes(c.Request.Context(), c.Param("name"), uint(id), input.SourceRecordID, requestActor(c))
		if err != nil {
			failure(c, http.StatusConflict, 17717, err.Error())
			return
		}
		c.JSON(http.StatusAccepted, envelope{Code: 0, Message: "success", Data: row})
	})
	compose.POST("/:name/:action", func(c *gin.Context) {
		action := c.Param("action")
		allowed := map[string]bool{"up": true, "down": true, "start": true, "stop": true, "restart": true, "pull": true, "build": true, "update": true}
		if !allowed[action] {
			failure(c, http.StatusNotFound, 18007, "Unknown Compose action")
			return
		}
		var input struct {
			ExpectedRevision string `json:"expected_revision"`
		}
		if c.Request.ContentLength != 0 && c.ShouldBindJSON(&input) != nil {
			failure(c, 400, 20403, "Invalid Project action request")
			return
		}
		row, err := deps.Compose.ActionWithRevision(c.Request.Context(), c.Param("name"), action, input.ExpectedRevision, strings.EqualFold(strings.TrimSpace(c.GetHeader(composeService.DockerSocketConfirmationHeader)), "true"))
		if err != nil {
			failure(c, http.StatusConflict, 18008, "Unable to start Compose action")
			return
		}
		recordAudit(c, deps.Audit, "compose."+action, "compose", c.Param("name"), "success")
		c.JSON(http.StatusAccepted, envelope{Code: 0, Message: "success", Data: row})
	})
	v1.GET("/settings", requireAuth(deps.Auth), func(c *gin.Context) {
		values, err := deps.Settings.Get(c.Request.Context())
		if err != nil {
			failure(c, http.StatusInternalServerError, 19001, "Unable to read settings")
			return
		}
		success(c, values)
	})
	v1.PUT("/settings", requireAuth(deps.Auth), func(c *gin.Context) {
		var input map[string]string
		if c.ShouldBindJSON(&input) != nil {
			failure(c, http.StatusBadRequest, 19002, "Invalid settings")
			return
		}
		if value := strings.TrimSpace(input["security.browser_origin"]); value != "" {
			origin, err := settingsService.ParseOrigin(value)
			if err != nil || origin != c.GetHeader("Origin") {
				failure(c, http.StatusBadRequest, 19004, "Browser origin must match the current page origin")
				return
			}
		}
		values, err := deps.Settings.Update(c.Request.Context(), input)
		if err != nil {
			failure(c, http.StatusBadRequest, 19003, err.Error())
			return
		}
		recordAudit(c, deps.Audit, "settings.update", "settings", "SUMA", "success")
		success(c, values)
	})
	v1.GET("/audit-logs", requireAuth(deps.Auth), func(c *gin.Context) {
		var rows []database.AuditLog
		var err error
		if nodeID := c.Query("node_id"); nodeID != "" {
			if deps.Nodes == nil {
				failure(c, http.StatusNotFound, 17002, "Docker node not found")
				return
			}
			if _, nodeErr := deps.Nodes.Get(c.Request.Context(), nodeID); nodeErr != nil {
				failure(c, http.StatusNotFound, 17002, "Docker node not found")
				return
			}
			rows, err = deps.Audit.ListForNode(c.Request.Context(), 100, nodeID)
		} else {
			switch c.DefaultQuery("scope", "all") {
			case task.ScopeControlPlane:
				rows, err = deps.Audit.ListControlPlane(c.Request.Context(), 100)
			case "all":
				rows, err = deps.Audit.List(c.Request.Context(), 100)
			default:
				failure(c, http.StatusBadRequest, 17003, "Scope must be control_plane or all")
				return
			}
		}
		if err != nil {
			failure(c, http.StatusInternalServerError, 17001, "Unable to list audit logs")
			return
		}
		success(c, rows)
	})
	v1.GET("/tasks", requireAuth(deps.Auth), func(c *gin.Context) {
		var rows []database.Task
		var err error
		if nodeID := c.Query("node_id"); nodeID != "" {
			if deps.Nodes == nil {
				failure(c, http.StatusNotFound, 16005, "Docker node not found")
				return
			}
			if _, nodeErr := deps.Nodes.Get(c.Request.Context(), nodeID); nodeErr != nil {
				failure(c, http.StatusNotFound, 16005, "Docker node not found")
				return
			}
			rows, err = deps.Tasks.ListForNode(c.Request.Context(), nodeID, c.Query("view") == "summary")
		} else {
			switch c.DefaultQuery("scope", task.ScopeControlPlane) {
			case task.ScopeControlPlane:
				rows, err = deps.Tasks.ListControlPlane(c.Request.Context(), c.Query("view") == "summary")
			case "all":
				rows, err = deps.Tasks.List(c.Request.Context(), c.Query("view") == "summary")
			default:
				failure(c, http.StatusBadRequest, 16006, "Scope must be control_plane or all")
				return
			}
		}
		if err != nil {
			failure(c, http.StatusInternalServerError, 16001, "Unable to list tasks")
			return
		}
		success(c, rows)
	})
	v1.GET("/tasks/:id", requireAuth(deps.Auth), func(c *gin.Context) {
		row, err := deps.Tasks.Record(c.Request.Context(), c.Param("id"))
		if err != nil {
			failure(c, http.StatusNotFound, 16007, "Task not found")
			return
		}
		success(c, row)
	})
	v1.GET("/tasks/:id/logs", requireAuth(deps.Auth), func(c *gin.Context) {
		rows, err := deps.Tasks.Logs(c.Request.Context(), c.Param("id"))
		if err != nil {
			failure(c, http.StatusInternalServerError, 16002, "Unable to list task logs")
			return
		}
		success(c, rows)
	})
	v1.GET("/tasks/:id/children", requireAuth(deps.Auth), func(c *gin.Context) {
		rows, err := deps.Tasks.Children(c.Request.Context(), c.Param("id"))
		if err != nil {
			failure(c, http.StatusInternalServerError, 16001, "Unable to list child tasks")
			return
		}
		success(c, rows)
	})
	v1.GET("/tasks/:id/steps", requireAuth(deps.Auth), func(c *gin.Context) {
		rows, err := deps.Tasks.Steps(c.Request.Context(), c.Param("id"))
		if err != nil {
			failure(c, http.StatusInternalServerError, 16004, "Unable to list task steps")
			return
		}
		success(c, rows)
	})
	v1.POST("/tasks/:id/cancel", requireAuth(deps.Auth), func(c *gin.Context) {
		if !deps.Tasks.Cancel(c.Param("id")) {
			failure(c, http.StatusConflict, 16003, "Task is not running")
			return
		}
		success(c, gin.H{"id": c.Param("id")})
	})
	v1.POST("/system/prune", requireAuth(deps.Auth), deprecatedDefaultNodeFor(deps, router), func(c *gin.Context) {
		var input struct {
			Confirm string `json:"confirm"`
		}
		if c.ShouldBindJSON(&input) != nil || input.Confirm != "PRUNE" {
			failure(c, http.StatusBadRequest, 19501, "Type PRUNE to confirm system cleanup")
			return
		}
		if deps.Cleanup == nil {
			failure(c, 503, 20601, "Cleanup service unavailable")
			return
		}
		row, err := deps.Cleanup.LegacyRun(c.Request.Context(), "local", cleanupActor(c))
		if err != nil {
			cleanupFailure(c, err)
			return
		}
		recordAudit(c, deps.Audit, "system.prune", "system", "local", "success")
		c.JSON(http.StatusAccepted, envelope{Code: 0, Message: "success", Data: row})
	})
	ws := router.Group("/ws/containers", requireAuth(deps.Auth), deprecatedDefaultNodeFor(deps, router))
	ws.GET("/:id/logs", func(c *gin.Context) { streamLogs(c, deps.Containers) })
	ws.GET("/:id/stats", func(c *gin.Context) { streamStats(c, deps.Containers) })
	ws.GET("/:id/terminal", func(c *gin.Context) { streamTerminal(c, deps.Containers) })
	taskWS := router.Group("/ws/tasks", requireAuth(deps.Auth))
	taskWS.GET("/:id", func(c *gin.Context) { streamTask(c, deps.Tasks) })
	staticHandler := gin.WrapH(webui.Handler())
	router.NoRoute(func(c *gin.Context) {
		// Never let the SPA fallback turn an unknown API endpoint into a 200
		// text/html response. Besides hiding routing/deployment mistakes, that
		// makes clients try to parse index.html as JSON.
		if strings.HasPrefix(c.Request.URL.Path, "/api/") {
			failure(c, http.StatusNotFound, 10004, "API endpoint not found")
			return
		}
		if strings.HasPrefix(c.Request.URL.Path, "/ws/") {
			failure(c, http.StatusNotFound, 10005, "WebSocket endpoint not found")
			return
		}
		staticHandler(c)
	})
	return router
}

func streamTask(c *gin.Context, service *task.Service) {
	connection, err := upgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		return
	}
	defer connection.Close()
	ctx, cancel := context.WithCancel(c.Request.Context())
	defer cancel()
	go watchDisconnect(connection, cancel)
	logs, _ := service.Logs(ctx, c.Param("id"))
	for _, log := range logs {
		if connection.WriteJSON(task.Event{Type: "log", Message: log.Message, Time: log.CreatedAt}) != nil {
			return
		}
	}
	events, unsubscribe := service.Subscribe(c.Param("id"))
	defer unsubscribe()
	// Subscribe before reading the current status so completion between the
	// handshake and subscription cannot leave a finished task stream waiting.
	current, err := service.Get(ctx, c.Param("id"))
	if err != nil {
		return
	}
	if connection.WriteJSON(task.Event{Type: "status", Status: current.Status, Progress: current.Progress, Message: current.Message, Time: time.Now()}) != nil {
		return
	}
	if current.Status == task.StatusSuccess || current.Status == task.StatusFailed || current.Status == task.StatusCanceled {
		return
	}
	for {
		var event task.Event
		select {
		case <-ctx.Done():
			return
		case value, open := <-events:
			if !open {
				return
			}
			event = value
		}
		connection.SetWriteDeadline(time.Now().Add(10 * time.Second))
		if connection.WriteJSON(event) != nil {
			return
		}
		if event.Status == task.StatusSuccess || event.Status == task.StatusFailed || event.Status == task.StatusCanceled {
			return
		}
	}
}

var upgrader = websocket.Upgrader{ReadBufferSize: 1024, WriteBufferSize: 4096, CheckOrigin: func(r *http.Request) bool {
	return policyFromRequest(r).AllowsOrigin(r)
}}

func streamLogs(c *gin.Context, service containerdomain.Service) {
	tail, ok := requestedLogTail(c)
	if !ok {
		return
	}
	connection, err := upgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		return
	}
	ctx, cancel := context.WithCancel(c.Request.Context())
	defer cancel()
	defer connection.Close()
	stream, err := service.Logs(ctx, c.Param("id"), c.Query("since"), strconv.Itoa(tail))
	if err != nil {
		_ = connection.WriteJSON(gin.H{"type": "error", "message": "Unable to open container logs"})
		return
	}
	defer stream.Close()
	go watchDisconnect(connection, cancel)
	writer := &websocketTextWriter{connection: connection}
	_, _ = io.Copy(writer, stream)
}

const defaultLogTail = 200
const maximumLogTail = 5000

func requestedLogTail(c *gin.Context) (int, bool) {
	tail, err := parseLogTail(c.Query("tail"))
	if err != nil {
		failure(c, http.StatusBadRequest, 10006, err.Error())
		return 0, false
	}
	return tail, true
}

func parseLogTail(value string) (int, error) {
	if value == "" {
		return defaultLogTail, nil
	}
	tail, err := strconv.Atoi(value)
	if err != nil || tail < 1 || tail > maximumLogTail {
		return 0, fmt.Errorf("Log tail must be between 1 and %d lines", maximumLogTail)
	}
	return tail, nil
}

func streamStats(c *gin.Context, service containerdomain.Service) {
	format := c.Query("format")
	if format != "" && format != "normalized" {
		failure(c, 400, 20230, "Invalid statistics format")
		return
	}
	connection, err := upgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		return
	}
	ctx, cancel := context.WithCancel(c.Request.Context())
	defer cancel()
	defer connection.Close()
	go watchDisconnect(connection, cancel)
	var stream io.ReadCloser
	if format == "normalized" {
		provider, ok := service.(containerdomain.ObservationProvider)
		if !ok {
			return
		}
		stream, err = containerdomain.OpenNormalizedStats(ctx, provider, c.Param("id"))
	} else {
		stream, err = service.Stats(ctx, c.Param("id"))
	}
	if err != nil {
		_ = connection.WriteJSON(gin.H{"type": "error", "message": "Unable to open container stats"})
		return
	}
	defer stream.Close()
	decoder := json.NewDecoder(stream)
	for {
		var sample json.RawMessage
		if decoder.Decode(&sample) != nil {
			return
		}
		connection.SetWriteDeadline(time.Now().Add(10 * time.Second))
		if connection.WriteMessage(websocket.TextMessage, sample) != nil {
			return
		}
	}
}

func streamTerminal(c *gin.Context, service containerdomain.Service) {
	connection, err := upgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		return
	}
	ctx, cancel := context.WithCancel(c.Request.Context())
	defer cancel()
	defer connection.Close()
	session, err := service.Terminal(ctx, c.Param("id"), 120, 36)
	if err != nil {
		_ = connection.WriteJSON(gin.H{"type": "error", "message": "Unable to open container terminal"})
		return
	}
	defer session.Close()
	done := make(chan struct{})
	go func() {
		defer close(done)
		buffer := make([]byte, 32*1024)
		for {
			count, err := session.Read(buffer)
			if count > 0 {
				connection.SetWriteDeadline(time.Now().Add(10 * time.Second))
				if connection.WriteMessage(websocket.BinaryMessage, buffer[:count]) != nil {
					return
				}
			}
			if err != nil {
				return
			}
		}
	}()
	for {
		select {
		case <-done:
			return
		default:
		}
		messageType, value, err := connection.ReadMessage()
		if err != nil {
			return
		}
		if messageType == websocket.BinaryMessage {
			if _, err := session.Write(value); err != nil {
				return
			}
			continue
		}
		var message struct {
			Type    string `json:"type"`
			Data    string `json:"data"`
			Columns uint   `json:"cols"`
			Rows    uint   `json:"rows"`
		}
		if json.Unmarshal(value, &message) != nil {
			continue
		}
		switch message.Type {
		case "input":
			if _, err := session.Write([]byte(message.Data)); err != nil {
				return
			}
		case "resize":
			if message.Columns > 0 && message.Rows > 0 {
				_ = session.Resize(ctx, message.Columns, message.Rows)
			}
		}
	}
}

type websocketTextWriter struct{ connection *websocket.Conn }

func (w *websocketTextWriter) Write(value []byte) (int, error) {
	w.connection.SetWriteDeadline(time.Now().Add(10 * time.Second))
	if err := w.connection.WriteMessage(websocket.TextMessage, value); err != nil {
		return 0, err
	}
	return len(value), nil
}
func watchDisconnect(connection *websocket.Conn, cancel context.CancelFunc) {
	defer cancel()
	connection.SetReadLimit(1024)
	for {
		if _, _, err := connection.ReadMessage(); err != nil {
			return
		}
	}
}

func recordAudit(c *gin.Context, service *audit.Service, action, resourceType, resourceName, result string) {
	if service == nil {
		return
	}
	var userID *uint
	if value, exists := c.Get("user"); exists {
		user := value.(auth.User)
		userID = &user.ID
	}
	for _, prefix := range []string{"container.", "image.", "network.", "volume.", "compose.", "project.", "system."} {
		if strings.HasPrefix(action, prefix) {
			_ = service.RecordForNode(c.Request.Context(), "local", "Local", userID, action, resourceType, resourceName, requestClientIP(c), result)
			return
		}
	}
	_ = service.RecordControlPlane(c.Request.Context(), userID, action, resourceType, resourceName, requestClientIP(c), result)
}

func currentUser(c *gin.Context) auth.User {
	value, _ := c.Get("user")
	return value.(auth.User)
}

func recordAccountAudit(service *audit.Service, c *gin.Context, user auth.User, action, result string) {
	if service == nil {
		return
	}
	_ = service.Record(c.Request.Context(), &user.ID, action, "account", fmt.Sprint(user.ID), requestClientIP(c), result)
}

func requestActor(c *gin.Context) cdService.Actor {
	actor := cdService.Actor{IP: requestClientIP(c)}
	if value, exists := c.Get("user"); exists {
		user := value.(auth.User)
		actor.UserID = &user.ID
		actor.Name = user.Username
	}
	return actor
}

func requireAuth(service *auth.Service) gin.HandlerFunc {
	return func(c *gin.Context) {
		token, _ := c.Cookie(sessionCookie)
		user, err := service.Authenticate(c.Request.Context(), token)
		if err != nil {
			failure(c, http.StatusUnauthorized, 11006, "Authentication required")
			c.Abort()
			return
		}
		c.Set("user", user)
		c.Next()
	}
}

func sessionCookieSecure(c *gin.Context, forceSecure bool) bool {
	if forceSecure || c.Request.TLS != nil {
		return true
	}
	origin, err := settingsService.ParseOrigin(c.GetHeader("Origin"))
	if err != nil || !strings.HasPrefix(origin, "https://") {
		return false
	}
	return strings.EqualFold(strings.TrimPrefix(origin, "https://"), c.Request.Host)
}

func setSessionCookie(c *gin.Context, token string, forceSecure bool) {
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(sessionCookie, token, 86400, "/", "", sessionCookieSecure(c, forceSecure), true)
}
func clearSessionCookie(c *gin.Context, forceSecure bool) {
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(sessionCookie, "", -1, "/", "", sessionCookieSecure(c, forceSecure), true)
}

func requestID() gin.HandlerFunc {
	return func(c *gin.Context) {
		id := c.GetHeader("X-Request-ID")
		if id == "" {
			id = time.Now().UTC().Format("20060102150405.000000000")
		}
		c.Header("X-Request-ID", id)
		c.Next()
	}
}

func securityHeaders() gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("X-Frame-Options", "DENY")
		c.Header("Referrer-Policy", "same-origin")
		c.Next()
	}
}
