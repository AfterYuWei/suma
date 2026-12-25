package gitprovider

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/suma/suma/server/internal/database"
	gitrepo "github.com/suma/suma/server/internal/git"
	"github.com/suma/suma/server/internal/outbound"
	"github.com/suma/suma/server/internal/secret"
	settingsService "github.com/suma/suma/server/internal/settings"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type cachedRepoPage struct {
	page      RepoPage
	expiresAt time.Time
}

type Service struct {
	db       *gorm.DB
	secrets  *secret.Store
	settings *settingsService.Service
	github   *githubAdapter
	gitlab   *gitlabAdapter
	cnb      *cnbAdapter
	now      func() time.Time

	cacheMu   sync.Mutex
	repoCache map[string]cachedRepoPage
}

func NewService(db *gorm.DB, secrets *secret.Store, settings *settingsService.Service) *Service {
	factory := outbound.ClientWithOptions
	return &Service{
		db:        db,
		secrets:   secrets,
		settings:  settings,
		github:    newGitHubAdapter(factory),
		gitlab:    newGitLabAdapter(factory),
		cnb:       newCNBAdapter(factory),
		now:       time.Now,
		repoCache: make(map[string]cachedRepoPage),
	}
}

func (s *Service) List(ctx context.Context) ([]database.GitProviderConnection, error) {
	var rows []database.GitProviderConnection
	if err := s.db.WithContext(ctx).Order("name ASC").Find(&rows).Error; err != nil {
		return nil, err
	}
	for i := range rows {
		if err := s.hydrateConnection(ctx, &rows[i]); err != nil {
			return nil, err
		}
	}
	return rows, nil
}

func (s *Service) Get(ctx context.Context, id uint) (database.GitProviderConnection, error) {
	var row database.GitProviderConnection
	if err := s.db.WithContext(ctx).First(&row, id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return database.GitProviderConnection{}, ErrNotFound
		}
		return database.GitProviderConnection{}, err
	}
	if err := s.hydrateConnection(ctx, &row); err != nil {
		return database.GitProviderConnection{}, err
	}
	return row, nil
}

func (s *Service) Brief(ctx context.Context, id uint) (*gitrepo.ProviderConnectionBrief, error) {
	var row database.GitProviderConnection
	if err := s.db.WithContext(ctx).First(&row, id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return briefFromConnection(row), nil
}

func (s *Service) hydrateConnection(ctx context.Context, row *database.GitProviderConnection) error {
	row.HasCustomCA = len(row.CustomCACiphertext) > 0
	var count int64
	if err := s.db.WithContext(ctx).Model(&database.DeliveryProject{}).Where("git_connection_id = ?", row.ID).Count(&count).Error; err != nil {
		return err
	}
	var extra int64
	if err := s.db.WithContext(ctx).Model(&database.ProjectCD{}).Where("enabled = true AND git_connection_id = ?", row.ID).Count(&extra).Error; err != nil {
		return err
	}
	row.UsedBy = count + extra

	var grants []database.GitProviderConnectionNode
	if err := s.db.WithContext(ctx).Where("connection_id = ?", row.ID).Order("node_id ASC").Find(&grants).Error; err != nil {
		return err
	}
	row.AuthorizedNodeIDs = make([]string, 0, len(grants))
	for _, grant := range grants {
		row.AuthorizedNodeIDs = append(row.AuthorizedNodeIDs, grant.NodeID)
	}
	if row.AppRecordID != nil && *row.AppRecordID > 0 {
		var app database.GitProviderApp
		if err := s.db.WithContext(ctx).First(&app, *row.AppRecordID).Error; err == nil {
			row.AppSlug = app.Slug
			row.AppHTMLURL = app.HTMLURL
		}
	}
	return nil
}

func (s *Service) CreateTokenConnection(ctx context.Context, input TokenConnectionInput) (database.GitProviderConnection, error) {
	providerType := strings.ToLower(strings.TrimSpace(input.ProviderType))
	if providerType != ProviderGitLab && providerType != ProviderCNB {
		return database.GitProviderConnection{}, errors.New("token connections support gitlab and cnb only; use GitHub App authorization for github")
	}
	name := strings.TrimSpace(input.Name)
	if name == "" || len(name) > 128 {
		return database.GitProviderConnection{}, errors.New("connection name is required (max 128 characters)")
	}
	token := strings.TrimSpace(input.Token)
	if token == "" {
		return database.GitProviderConnection{}, errors.New("access token is required")
	}
	baseURL, allowHTTP, err := normalizeBaseURL(providerType, input.BaseURL)
	if err != nil {
		return database.GitProviderConnection{}, err
	}
	customCA := strings.TrimSpace(input.CustomCA)
	if customCA != "" {
		if providerType != ProviderGitLab || allowHTTP {
			return database.GitProviderConnection{}, errors.New("custom CA is only supported for HTTPS GitLab connections")
		}
		if _, err := outbound.ClientWithOptions(input.AllowPrivate, false, customCA); err != nil {
			return database.GitProviderConnection{}, err
		}
	}
	allowPrivate := input.AllowPrivate && providerType == ProviderGitLab
	row := database.GitProviderConnection{
		ProviderType:     providerType,
		Name:             name,
		BaseURL:          baseURL,
		AllowPrivate:     allowPrivate,
		TokenFingerprint: fingerprintSecret(token),
		Status:           StatusConnected,
	}
	resolved := resolvedConnection{
		Row:       row,
		Token:     token,
		CustomCA:  customCA,
		AllowHTTP: allowHTTP,
	}
	account, err := s.verifyResolved(ctx, resolved)
	if err != nil {
		return database.GitProviderConnection{}, err
	}
	now := s.now().UTC()
	row.ExternalAccountID = account.ID
	row.ExternalAccountLogin = account.Login
	row.ExternalAccountType = account.Type
	row.LastVerifiedAt = &now

	encryptedToken, err := s.secrets.Encrypt(token)
	if err != nil {
		return database.GitProviderConnection{}, err
	}
	row.TokenCiphertext = encryptedToken
	if customCA != "" {
		encryptedCA, err := s.secrets.Encrypt(customCA)
		if err != nil {
			return database.GitProviderConnection{}, err
		}
		row.CustomCACiphertext = encryptedCA
	}

	if err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&row).Error; err != nil {
			return err
		}
		return replaceProviderGrants(ctx, tx, row.ID, input.AuthorizedNodeIDs)
	}); err != nil {
		return database.GitProviderConnection{}, err
	}
	if err := s.hydrateConnection(ctx, &row); err != nil {
		return database.GitProviderConnection{}, err
	}
	return row, nil
}

func (s *Service) UpdateConnection(ctx context.Context, id uint, input ConnectionUpdateInput) (database.GitProviderConnection, error) {
	var row database.GitProviderConnection
	if err := s.db.WithContext(ctx).First(&row, id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return database.GitProviderConnection{}, ErrNotFound
		}
		return database.GitProviderConnection{}, err
	}
	name := strings.TrimSpace(input.Name)
	if name == "" || len(name) > 128 {
		return database.GitProviderConnection{}, errors.New("connection name is required (max 128 characters)")
	}
	row.Name = name

	needsVerify := false
	resolved, err := s.resolveConnection(ctx, row)
	if err != nil {
		return database.GitProviderConnection{}, err
	}

	if row.ProviderType == ProviderGitLab {
		if strings.TrimSpace(input.BaseURL) != "" {
			normalized, allowHTTP, urlErr := normalizeBaseURL(ProviderGitLab, input.BaseURL)
			if urlErr != nil {
				return database.GitProviderConnection{}, urlErr
			}
			if normalized != row.BaseURL {
				var used int64
				if err := s.db.WithContext(ctx).Model(&database.DeliveryProject{}).Where("git_connection_id = ?", row.ID).Count(&used).Error; err != nil {
					return database.GitProviderConnection{}, err
				}
				var usedSingle int64
				if err := s.db.WithContext(ctx).Model(&database.ProjectCD{}).Where("enabled = true AND git_connection_id = ?", row.ID).Count(&usedSingle).Error; err != nil {
					return database.GitProviderConnection{}, err
				}
				if used+usedSingle > 0 {
					return database.GitProviderConnection{}, errors.New("cannot change GitLab instance URL while delivery projects reference this connection")
				}
				row.BaseURL = normalized
				resolved.Row.BaseURL = normalized
				resolved.AllowHTTP = allowHTTP
				needsVerify = true
			}
		}
		if input.AllowPrivate != nil && *input.AllowPrivate != row.AllowPrivate {
			row.AllowPrivate = *input.AllowPrivate
			resolved.Row.AllowPrivate = *input.AllowPrivate
			needsVerify = true
		}
		if input.CustomCA != nil {
			ca := strings.TrimSpace(*input.CustomCA)
			if ca == "" {
				row.CustomCACiphertext = nil
				resolved.CustomCA = ""
				needsVerify = true
			} else {
				if resolved.AllowHTTP {
					return database.GitProviderConnection{}, errors.New("custom CA is only supported for HTTPS GitLab connections")
				}
				if _, err := outbound.ClientWithOptions(row.AllowPrivate, false, ca); err != nil {
					return database.GitProviderConnection{}, err
				}
				enc, err := s.secrets.Encrypt(ca)
				if err != nil {
					return database.GitProviderConnection{}, err
				}
				row.CustomCACiphertext = enc
				resolved.CustomCA = ca
				needsVerify = true
			}
		}
		if resolved.AllowHTTP {
			row.CustomCACiphertext = nil
			resolved.CustomCA = ""
		}
	}

	if row.ProviderType == ProviderGitLab || row.ProviderType == ProviderCNB {
		if token := strings.TrimSpace(input.Token); token != "" {
			enc, err := s.secrets.Encrypt(token)
			if err != nil {
				return database.GitProviderConnection{}, err
			}
			row.TokenCiphertext = enc
			row.TokenFingerprint = fingerprintSecret(token)
			resolved.Token = token
			needsVerify = true
		}
	}

	if needsVerify {
		account, verifyErr := s.verifyResolved(ctx, resolved)
		if verifyErr != nil {
			return database.GitProviderConnection{}, verifyErr
		}
		now := s.now().UTC()
		if account.ID != "" {
			row.ExternalAccountID = account.ID
		}
		if account.Login != "" {
			row.ExternalAccountLogin = account.Login
		}
		if account.Type != "" {
			row.ExternalAccountType = account.Type
		}
		row.Status = StatusConnected
		row.LastError = ""
		row.LastVerifiedAt = &now
	}

	if err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Save(&row).Error; err != nil {
			return err
		}
		if input.AuthorizedNodeIDs != nil {
			return replaceProviderGrants(ctx, tx, row.ID, input.AuthorizedNodeIDs)
		}
		return nil
	}); err != nil {
		return database.GitProviderConnection{}, err
	}
	s.invalidateRepoCache(row.ID)
	if err := s.hydrateConnection(ctx, &row); err != nil {
		return database.GitProviderConnection{}, err
	}
	return row, nil
}

func (s *Service) VerifyConnection(ctx context.Context, id uint) (database.GitProviderConnection, error) {
	var row database.GitProviderConnection
	if err := s.db.WithContext(ctx).First(&row, id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return database.GitProviderConnection{}, ErrNotFound
		}
		return database.GitProviderConnection{}, err
	}
	resolved, err := s.resolveConnection(ctx, row)
	if err != nil {
		return database.GitProviderConnection{}, err
	}
	account, verifyErr := s.verifyResolved(ctx, resolved)
	now := s.now().UTC()
	updates := map[string]any{"last_verified_at": now}
	if verifyErr != nil {
		updates["status"] = StatusError
		updates["last_error"] = sanitizeProviderError(verifyErr)
	} else {
		updates["status"] = StatusConnected
		updates["last_error"] = ""
		if account.ID != "" {
			updates["external_account_id"] = account.ID
		}
		if account.Login != "" {
			updates["external_account_login"] = account.Login
		}
		if account.Type != "" {
			updates["external_account_type"] = account.Type
		}
	}
	if err := s.db.WithContext(ctx).Model(&database.GitProviderConnection{}).Where("id = ?", row.ID).Updates(updates).Error; err != nil {
		return database.GitProviderConnection{}, err
	}
	s.invalidateRepoCache(row.ID)
	updated, err := s.Get(ctx, row.ID)
	if err != nil {
		return database.GitProviderConnection{}, err
	}
	if verifyErr != nil {
		return updated, verifyErr
	}
	return updated, nil
}

func (s *Service) DeleteConnection(ctx context.Context, id uint) error {
	var row database.GitProviderConnection
	if err := s.db.WithContext(ctx).First(&row, id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrNotFound
		}
		return err
	}
	if err := s.hydrateConnection(ctx, &row); err != nil {
		return err
	}
	if row.UsedBy > 0 {
		return ErrInUse
	}
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("connection_id = ?", id).Delete(&database.GitProviderConnectionNode{}).Error; err != nil {
			return err
		}
		if err := tx.Delete(&database.GitProviderConnection{}, id).Error; err != nil {
			return err
		}
		if row.AppRecordID != nil && *row.AppRecordID > 0 {
			var remaining int64
			if err := tx.Model(&database.GitProviderConnection{}).Where("app_record_id = ?", *row.AppRecordID).Count(&remaining).Error; err != nil {
				return err
			}
			if remaining == 0 {
				if err := tx.Delete(&database.GitProviderApp{}, *row.AppRecordID).Error; err != nil {
					return err
				}
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	s.github.invalidateToken(id)
	s.invalidateRepoCache(id)
	return nil
}

func (s *Service) AuthorizedForNodes(ctx context.Context, connectionID uint, nodeIDs []string) error {
	var exists int64
	if err := s.db.WithContext(ctx).Model(&database.GitProviderConnection{}).Where("id = ?", connectionID).Count(&exists).Error; err != nil {
		return err
	}
	if exists == 0 {
		return ErrNotFound
	}
	unique := uniqueNonEmpty(nodeIDs)
	if len(unique) == 0 {
		return nil
	}
	var granted int64
	if err := s.db.WithContext(ctx).Model(&database.GitProviderConnectionNode{}).
		Where("connection_id = ? AND node_id IN ?", connectionID, unique).
		Count(&granted).Error; err != nil {
		return err
	}
	if int(granted) != len(unique) {
		return ErrUnauthorizedNodes
	}
	return nil
}

func (s *Service) GrantNodes(ctx context.Context, grants []ProviderNodeGrant) error {
	if len(grants) == 0 {
		return errors.New("at least one provider connection node grant is required")
	}
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		for _, grant := range grants {
			if grant.ConnectionID == 0 {
				return errors.New("connection_id is required")
			}
			var exists int64
			if err := tx.Model(&database.GitProviderConnection{}).Where("id = ?", grant.ConnectionID).Count(&exists).Error; err != nil {
				return err
			}
			if exists == 0 {
				return ErrNotFound
			}
			nodeIDs := uniqueNonEmpty(grant.NodeIDs)
			if len(nodeIDs) == 0 {
				continue
			}
			var nodeCount int64
			if err := tx.Model(&database.Node{}).Where("id IN ?", nodeIDs).Count(&nodeCount).Error; err != nil {
				return err
			}
			if int(nodeCount) != len(nodeIDs) {
				return errors.New("one or more target nodes do not exist")
			}
			rows := make([]database.GitProviderConnectionNode, 0, len(nodeIDs))
			for _, nodeID := range nodeIDs {
				rows = append(rows, database.GitProviderConnectionNode{ConnectionID: grant.ConnectionID, NodeID: nodeID})
			}
			if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&rows).Error; err != nil {
				return err
			}
		}
		return nil
	})
}

func (s *Service) StartGitHubManifest(ctx context.Context, userID uint, input ManifestStartInput) (ManifestStartResult, error) {
	origin, err := s.browserOrigin(ctx)
	if err != nil {
		return ManifestStartResult{}, err
	}
	targetOrg := strings.TrimSpace(input.TargetOrg)
	if targetOrg != "" && !validOrgPattern.MatchString(targetOrg) {
		return ManifestStartResult{}, errors.New("invalid GitHub organization name")
	}
	suffix, err := randomHex(3)
	if err != nil {
		return ManifestStartResult{}, err
	}
	appName := "SUMA-GitOps-" + suffix
	manifest, err := s.github.buildManifest(origin, appName)
	if err != nil {
		return ManifestStartResult{}, err
	}
	rawState, err := randomHex(24)
	if err != nil {
		return ManifestStartResult{}, err
	}
	nodesJSON, _ := json.Marshal(uniqueNonEmpty(input.AuthorizedNodeIDs))
	now := s.now().UTC()
	stateRow := database.GitProviderOAuthState{
		StateHash:             hashState(rawState),
		Flow:                  flowGitHubManifest,
		UserID:                userID,
		ConnectionName:        strings.TrimSpace(input.Name),
		TargetOrg:             targetOrg,
		AuthorizedNodeIDsJSON: string(nodesJSON),
		ExpiresAt:             now.Add(10 * time.Minute),
		CreatedAt:             now,
	}
	if err := s.db.WithContext(ctx).Create(&stateRow).Error; err != nil {
		return ManifestStartResult{}, err
	}
	s.pruneExpiredStates(ctx)
	return ManifestStartResult{
		ActionURL: s.github.manifestActionURL(targetOrg, rawState),
		Manifest:  manifest,
	}, nil
}

func (s *Service) CompleteGitHubManifest(ctx context.Context, userID uint, state, code string) (string, database.GitProviderApp, error) {
	if strings.TrimSpace(state) == "" || strings.TrimSpace(code) == "" {
		return "", database.GitProviderApp{}, ErrStateInvalid
	}
	consumed, err := s.consumeState(ctx, flowGitHubManifest, userID, state)
	if err != nil {
		return "", database.GitProviderApp{}, err
	}
	converted, err := s.github.convertManifest(ctx, strings.TrimSpace(code))
	if err != nil {
		return "", database.GitProviderApp{}, err
	}
	encryptedPEM, err := s.secrets.Encrypt(converted.PEM)
	if err != nil {
		return "", database.GitProviderApp{}, err
	}
	appRow := database.GitProviderApp{
		ProviderType:         ProviderGitHub,
		Name:                 converted.Name,
		AppID:                converted.ID,
		Slug:                 converted.Slug,
		HTMLURL:              converted.HTMLURL,
		OwnerLogin:           converted.Owner.Login,
		OwnerType:            strings.ToLower(converted.Owner.Type),
		PrivateKeyCiphertext: encryptedPEM,
	}
	if err := s.db.WithContext(ctx).Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "provider_type"}, {Name: "app_id"}},
		DoUpdates: clause.AssignmentColumns([]string{"name", "slug", "html_url", "owner_login", "owner_type", "private_key_ciphertext", "updated_at"}),
	}).Create(&appRow).Error; err != nil {
		return "", database.GitProviderApp{}, err
	}
	if err := s.db.WithContext(ctx).Where("provider_type = ? AND app_id = ?", ProviderGitHub, converted.ID).First(&appRow).Error; err != nil {
		return "", database.GitProviderApp{}, err
	}
	installState, err := randomHex(24)
	if err != nil {
		return "", database.GitProviderApp{}, err
	}
	now := s.now().UTC()
	nextState := database.GitProviderOAuthState{
		StateHash:             hashState(installState),
		Flow:                  flowGitHubInstall,
		UserID:                userID,
		AppRecordID:           &appRow.ID,
		ConnectionName:        consumed.ConnectionName,
		TargetOrg:             consumed.TargetOrg,
		AuthorizedNodeIDsJSON: consumed.AuthorizedNodeIDsJSON,
		ExpiresAt:             now.Add(15 * time.Minute),
		CreatedAt:             now,
	}
	if err := s.db.WithContext(ctx).Create(&nextState).Error; err != nil {
		return "", database.GitProviderApp{}, err
	}
	return s.github.installURL(appRow.Slug, installState), appRow, nil
}

func (s *Service) StartGitHubInstall(ctx context.Context, userID uint, appRecordID uint, input InstallStartInput) (InstallStartResult, error) {
	if _, err := s.browserOrigin(ctx); err != nil {
		return InstallStartResult{}, err
	}
	var app database.GitProviderApp
	if err := s.db.WithContext(ctx).Where("id = ? AND provider_type = ?", appRecordID, ProviderGitHub).First(&app).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return InstallStartResult{}, errors.New("GitHub App registration not found")
		}
		return InstallStartResult{}, err
	}
	installState, err := randomHex(24)
	if err != nil {
		return InstallStartResult{}, err
	}
	nodesJSON, _ := json.Marshal(uniqueNonEmpty(input.AuthorizedNodeIDs))
	now := s.now().UTC()
	stateRow := database.GitProviderOAuthState{
		StateHash:             hashState(installState),
		Flow:                  flowGitHubInstall,
		UserID:                userID,
		AppRecordID:           &app.ID,
		ConnectionName:        strings.TrimSpace(input.Name),
		AuthorizedNodeIDsJSON: string(nodesJSON),
		ExpiresAt:             now.Add(15 * time.Minute),
		CreatedAt:             now,
	}
	if err := s.db.WithContext(ctx).Create(&stateRow).Error; err != nil {
		return InstallStartResult{}, err
	}
	return InstallStartResult{RedirectURL: s.github.installURL(app.Slug, installState)}, nil
}

func (s *Service) CompleteGitHubInstall(ctx context.Context, userID uint, state string, installationID int64) (database.GitProviderConnection, error) {
	if strings.TrimSpace(state) == "" || installationID <= 0 {
		return database.GitProviderConnection{}, ErrStateInvalid
	}
	consumed, err := s.consumeState(ctx, flowGitHubInstall, userID, state)
	if err != nil {
		return database.GitProviderConnection{}, err
	}
	if consumed.AppRecordID == nil || *consumed.AppRecordID == 0 {
		return database.GitProviderConnection{}, errors.New("GitHub App reference is missing from install session")
	}
	var app database.GitProviderApp
	if err := s.db.WithContext(ctx).First(&app, *consumed.AppRecordID).Error; err != nil {
		return database.GitProviderConnection{}, err
	}
	privateKey, err := s.secrets.Decrypt(app.PrivateKeyCiphertext)
	if err != nil {
		return database.GitProviderConnection{}, err
	}
	account, err := s.github.getInstallation(ctx, app.AppID, privateKey, installationID)
	if err != nil {
		return database.GitProviderConnection{}, err
	}
	var initialNodes []string
	_ = json.Unmarshal([]byte(consumed.AuthorizedNodeIDsJSON), &initialNodes)
	now := s.now().UTC()

	var row database.GitProviderConnection
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		findErr := tx.Where("provider_type = ? AND app_record_id = ? AND installation_id = ?", ProviderGitHub, app.ID, installationID).First(&row).Error
		if findErr == nil {
			row.ExternalAccountID = account.ID
			row.ExternalAccountLogin = account.Login
			row.ExternalAccountType = account.Type
			row.Status = StatusConnected
			row.LastError = ""
			row.LastVerifiedAt = &now
			if err := tx.Save(&row).Error; err != nil {
				return err
			}
			if len(initialNodes) > 0 {
				return appendProviderGrants(ctx, tx, row.ID, initialNodes)
			}
			return nil
		}
		if !errors.Is(findErr, gorm.ErrRecordNotFound) {
			return findErr
		}
		name := strings.TrimSpace(consumed.ConnectionName)
		if name == "" {
			if account.Login != "" {
				name = "GitHub (" + account.Login + ")"
			} else {
				name = fmt.Sprintf("GitHub #%d", installationID)
			}
		}
		name, err = s.ensureUniqueName(ctx, tx, name)
		if err != nil {
			return err
		}
		instID := installationID
		appID := app.ID
		row = database.GitProviderConnection{
			ProviderType:         ProviderGitHub,
			Name:                 name,
			AppRecordID:          &appID,
			BaseURL:              DefaultGitHubWeb,
			InstallationID:       &instID,
			ExternalAccountID:    account.ID,
			ExternalAccountLogin: account.Login,
			ExternalAccountType:  account.Type,
			Status:               StatusConnected,
			LastVerifiedAt:       &now,
		}
		if err := tx.Create(&row).Error; err != nil {
			return err
		}
		return replaceProviderGrants(ctx, tx, row.ID, initialNodes)
	})
	if err != nil {
		return database.GitProviderConnection{}, err
	}
	s.github.invalidateToken(row.ID)
	s.invalidateRepoCache(row.ID)
	if err := s.hydrateConnection(ctx, &row); err != nil {
		return database.GitProviderConnection{}, err
	}
	return row, nil
}

func (s *Service) ListRepositories(ctx context.Context, connectionID uint, query RepoQuery) (RepoPage, error) {
	resolved, err := s.loadAndResolve(ctx, connectionID)
	if err != nil {
		return RepoPage{}, err
	}
	cacheKey := fmt.Sprintf("%d|%s|%s|%d|%d", connectionID, strings.ToLower(strings.TrimSpace(query.Search)), strings.ToLower(strings.TrimSpace(query.Namespace)), query.Page, query.PerPage)
	if !query.Refresh {
		s.cacheMu.Lock()
		if cached, ok := s.repoCache[cacheKey]; ok && s.now().Before(cached.expiresAt) {
			s.cacheMu.Unlock()
			return cached.page, nil
		}
		s.cacheMu.Unlock()
	}
	var page RepoPage
	switch resolved.Row.ProviderType {
	case ProviderGitHub:
		page, err = s.github.ListRepositories(ctx, resolved, query)
	case ProviderGitLab:
		page, err = s.gitlab.ListRepositories(ctx, resolved, query)
	case ProviderCNB:
		page, err = s.cnb.ListRepositories(ctx, resolved, query)
	default:
		return RepoPage{}, fmt.Errorf("unsupported provider %q", resolved.Row.ProviderType)
	}
	if err != nil {
		s.markConnectionError(ctx, connectionID, err)
		return RepoPage{}, err
	}
	s.cacheMu.Lock()
	if len(s.repoCache) > 256 {
		s.repoCache = make(map[string]cachedRepoPage)
	}
	s.repoCache[cacheKey] = cachedRepoPage{page: page, expiresAt: s.now().Add(45 * time.Second)}
	s.cacheMu.Unlock()
	return page, nil
}

func (s *Service) ListRefs(ctx context.Context, connectionID uint, repo RemoteRepoRef) (RefList, error) {
	resolved, err := s.loadAndResolve(ctx, connectionID)
	if err != nil {
		return RefList{}, err
	}
	var refs RefList
	switch resolved.Row.ProviderType {
	case ProviderGitHub:
		refs, err = s.github.ListRefs(ctx, resolved, repo)
	case ProviderGitLab:
		refs, err = s.gitlab.ListRefs(ctx, resolved, repo)
	case ProviderCNB:
		refs, err = s.cnb.ListRefs(ctx, resolved, repo)
	default:
		return RefList{}, fmt.Errorf("unsupported provider %q", resolved.Row.ProviderType)
	}
	if err != nil {
		s.markConnectionError(ctx, connectionID, err)
		return RefList{}, err
	}
	return refs, nil
}

func (s *Service) DetectComposeFiles(ctx context.Context, connectionID uint, repo RemoteRepoRef, ref string) (ComposeDiscovery, error) {
	resolved, err := s.loadAndResolve(ctx, connectionID)
	if err != nil {
		return ComposeDiscovery{}, err
	}
	var discovery ComposeDiscovery
	switch resolved.Row.ProviderType {
	case ProviderGitHub:
		discovery, err = s.github.DetectComposeFiles(ctx, resolved, repo, ref)
	case ProviderGitLab:
		discovery, err = s.gitlab.DetectComposeFiles(ctx, resolved, repo, ref)
	case ProviderCNB:
		discovery, err = s.cnb.DetectComposeFiles(ctx, resolved, repo, ref)
	default:
		return ComposeDiscovery{}, fmt.Errorf("unsupported provider %q", resolved.Row.ProviderType)
	}
	if err != nil {
		s.markConnectionError(ctx, connectionID, err)
		return ComposeDiscovery{}, err
	}
	return discovery, nil
}

func (s *Service) ReadFile(ctx context.Context, connectionID uint, repo RemoteRepoRef, ref, filePath string) (RemoteFileContent, error) {
	if _, err := normalizeRepoFilePath(filePath); err != nil {
		return RemoteFileContent{}, err
	}
	resolved, err := s.loadAndResolve(ctx, connectionID)
	if err != nil {
		return RemoteFileContent{}, err
	}
	var file RemoteFileContent
	switch resolved.Row.ProviderType {
	case ProviderGitHub:
		file, err = s.github.ReadFile(ctx, resolved, repo, ref, filePath)
	case ProviderGitLab:
		file, err = s.gitlab.ReadFile(ctx, resolved, repo, ref, filePath)
	case ProviderCNB:
		file, err = s.cnb.ReadFile(ctx, resolved, repo, ref, filePath)
	default:
		return RemoteFileContent{}, fmt.Errorf("unsupported provider %q", resolved.Row.ProviderType)
	}
	if err != nil {
		if !errors.Is(err, ErrFileNotFound) {
			s.markConnectionError(ctx, connectionID, err)
		}
		return RemoteFileContent{}, err
	}
	return file, nil
}

func (s *Service) ValidateRepositoryForConnection(ctx context.Context, connectionID uint, nodeIDs []string, cloneURL string) (bool, error) {
	var row database.GitProviderConnection
	if err := s.db.WithContext(ctx).First(&row, connectionID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return false, ErrNotFound
		}
		return false, err
	}
	if err := s.AuthorizedForNodes(ctx, connectionID, nodeIDs); err != nil {
		return false, err
	}
	return ValidateCloneURLForConnection(row, cloneURL)
}

func (s *Service) ResolveCloneCredential(ctx context.Context, connectionID uint, nodeIDs []string, cloneURL string) (gitrepo.CredentialMaterial, error) {
	resolved, err := s.loadAndResolve(ctx, connectionID)
	if err != nil {
		return gitrepo.CredentialMaterial{}, err
	}
	if len(nodeIDs) > 0 {
		if err := s.AuthorizedForNodes(ctx, connectionID, nodeIDs); err != nil {
			return gitrepo.CredentialMaterial{}, err
		}
	}
	if strings.TrimSpace(cloneURL) != "" {
		if _, err := ValidateCloneURLForConnection(resolved.Row, cloneURL); err != nil {
			return gitrepo.CredentialMaterial{}, err
		}
	}
	var material gitrepo.CredentialMaterial
	switch resolved.Row.ProviderType {
	case ProviderGitHub:
		material, err = s.github.CloneCredential(ctx, resolved)
	case ProviderGitLab:
		material, err = s.gitlab.CloneCredential(ctx, resolved)
	case ProviderCNB:
		material, err = s.cnb.CloneCredential(ctx, resolved)
	default:
		return gitrepo.CredentialMaterial{}, fmt.Errorf("unsupported provider %q", resolved.Row.ProviderType)
	}
	if err != nil {
		s.markConnectionError(ctx, connectionID, err)
		return gitrepo.CredentialMaterial{}, err
	}
	now := s.now().UTC()
	_ = s.db.WithContext(ctx).Model(&database.GitProviderConnection{}).Where("id = ?", connectionID).Updates(map[string]any{
		"last_used_at": now,
		"status":       StatusConnected,
		"last_error":   "",
	}).Error
	return material, nil
}

func (s *Service) loadAndResolve(ctx context.Context, id uint) (resolvedConnection, error) {
	var row database.GitProviderConnection
	if err := s.db.WithContext(ctx).First(&row, id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return resolvedConnection{}, ErrNotFound
		}
		return resolvedConnection{}, err
	}
	return s.resolveConnection(ctx, row)
}

func (s *Service) resolveConnection(ctx context.Context, row database.GitProviderConnection) (resolvedConnection, error) {
	_, allowHTTP, err := normalizeBaseURL(row.ProviderType, row.BaseURL)
	if err != nil {
		return resolvedConnection{}, err
	}
	resolved := resolvedConnection{
		Row:       row,
		AllowHTTP: allowHTTP,
	}
	if len(row.TokenCiphertext) > 0 {
		token, err := s.secrets.Decrypt(row.TokenCiphertext)
		if err != nil {
			return resolvedConnection{}, fmt.Errorf("decrypt provider token: %w", err)
		}
		resolved.Token = token
	}
	if len(row.CustomCACiphertext) > 0 {
		ca, err := s.secrets.Decrypt(row.CustomCACiphertext)
		if err != nil {
			return resolvedConnection{}, fmt.Errorf("decrypt provider custom CA: %w", err)
		}
		resolved.CustomCA = ca
	}
	if row.AppRecordID != nil && *row.AppRecordID > 0 {
		var app database.GitProviderApp
		if err := s.db.WithContext(ctx).First(&app, *row.AppRecordID).Error; err != nil {
			return resolvedConnection{}, err
		}
		key, err := s.secrets.Decrypt(app.PrivateKeyCiphertext)
		if err != nil {
			return resolvedConnection{}, fmt.Errorf("decrypt GitHub App private key: %w", err)
		}
		resolved.App = &app
		resolved.PrivateKey = key
	}
	return resolved, nil
}

func (s *Service) verifyResolved(ctx context.Context, resolved resolvedConnection) (AccountInfo, error) {
	switch resolved.Row.ProviderType {
	case ProviderGitHub:
		return s.github.Verify(ctx, resolved)
	case ProviderGitLab:
		return s.gitlab.Verify(ctx, resolved)
	case ProviderCNB:
		return s.cnb.Verify(ctx, resolved)
	default:
		return AccountInfo{}, fmt.Errorf("unsupported provider %q", resolved.Row.ProviderType)
	}
}

func (s *Service) browserOrigin(ctx context.Context) (string, error) {
	if s.settings == nil {
		return "", ErrOriginNotSet
	}
	if policy := s.settings.Security(); policy != nil && policy.BrowserOrigin != "" {
		return policy.BrowserOrigin, nil
	}
	values, err := s.settings.Get(ctx)
	if err != nil {
		return "", err
	}
	origin := strings.TrimSpace(values["security.browser_origin"])
	if origin == "" {
		return "", ErrOriginNotSet
	}
	parsed, err := settingsService.ParseOrigin(origin)
	if err != nil {
		return "", fmt.Errorf("invalid security.browser_origin: %w", err)
	}
	return parsed, nil
}

func (s *Service) consumeState(ctx context.Context, flow string, userID uint, rawState string) (database.GitProviderOAuthState, error) {
	now := s.now().UTC()
	hash := hashState(strings.TrimSpace(rawState))
	var consumed database.GitProviderOAuthState
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		result := tx.Model(&database.GitProviderOAuthState{}).
			Where("state_hash = ? AND flow = ? AND user_id = ? AND consumed_at IS NULL AND expires_at > ?", hash, flow, userID, now).
			Update("consumed_at", now)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrStateInvalid
		}
		return tx.Where("state_hash = ?", hash).First(&consumed).Error
	})
	return consumed, err
}

func (s *Service) pruneExpiredStates(ctx context.Context) {
	cutoff := s.now().UTC().Add(-1 * time.Hour)
	_ = s.db.WithContext(ctx).Where("expires_at < ?", cutoff).Delete(&database.GitProviderOAuthState{}).Error
}

func (s *Service) ensureUniqueName(ctx context.Context, tx *gorm.DB, base string) (string, error) {
	candidate := base
	for i := 1; i <= 50; i++ {
		var count int64
		if err := tx.Model(&database.GitProviderConnection{}).Where("name = ?", candidate).Count(&count).Error; err != nil {
			return "", err
		}
		if count == 0 {
			return candidate, nil
		}
		candidate = fmt.Sprintf("%s (%d)", base, i+1)
	}
	suffix, err := randomHex(3)
	if err != nil {
		return "", err
	}
	return base + "-" + suffix, nil
}

func (s *Service) markConnectionError(ctx context.Context, id uint, err error) {
	_ = s.db.WithContext(ctx).Model(&database.GitProviderConnection{}).Where("id = ?", id).Updates(map[string]any{
		"status":     StatusError,
		"last_error": sanitizeProviderError(err),
	}).Error
}

func (s *Service) invalidateRepoCache(connectionID uint) {
	prefix := fmt.Sprintf("%d|", connectionID)
	s.cacheMu.Lock()
	for key := range s.repoCache {
		if strings.HasPrefix(key, prefix) {
			delete(s.repoCache, key)
		}
	}
	s.cacheMu.Unlock()
}

func sanitizeProviderError(err error) string {
	if err == nil {
		return ""
	}
	msg := strings.TrimSpace(err.Error())
	if len(msg) > 512 {
		msg = msg[:512]
	}
	return msg
}

func replaceProviderGrants(ctx context.Context, tx *gorm.DB, connectionID uint, nodeIDs []string) error {
	if err := tx.WithContext(ctx).Where("connection_id = ?", connectionID).Delete(&database.GitProviderConnectionNode{}).Error; err != nil {
		return err
	}
	return appendProviderGrants(ctx, tx, connectionID, nodeIDs)
}

func appendProviderGrants(ctx context.Context, tx *gorm.DB, connectionID uint, nodeIDs []string) error {
	unique := uniqueNonEmpty(nodeIDs)
	if len(unique) == 0 {
		return nil
	}
	var count int64
	if err := tx.WithContext(ctx).Model(&database.Node{}).Where("id IN ?", unique).Count(&count).Error; err != nil {
		return err
	}
	if int(count) != len(unique) {
		return errors.New("one or more authorized nodes do not exist")
	}
	rows := make([]database.GitProviderConnectionNode, 0, len(unique))
	for _, nodeID := range unique {
		rows = append(rows, database.GitProviderConnectionNode{ConnectionID: connectionID, NodeID: nodeID})
	}
	return tx.WithContext(ctx).Clauses(clause.OnConflict{DoNothing: true}).Create(&rows).Error
}

func uniqueNonEmpty(items []string) []string {
	out := make([]string, 0, len(items))
	for _, item := range items {
		trimmed := strings.TrimSpace(item)
		if trimmed != "" && !slices.Contains(out, trimmed) {
			out = append(out, trimmed)
		}
	}
	return out
}

func randomHex(byteCount int) (string, error) {
	buf := make([]byte, byteCount)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}
