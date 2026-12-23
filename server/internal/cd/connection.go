package cd

import (
	"context"
	"errors"
	"fmt"
	"time"

	gitrepo "github.com/suma/suma/server/internal/git"
)

type ConnectionInput struct {
	Repository gitrepo.Repository `json:"repository"`
	NodeIDs    []string           `json:"node_ids"`
}

// TestConnection uses draft configuration without saving it or queuing a sync.
func (s *Service) TestConnection(ctx context.Context, name string, input ConnectionInput) (gitrepo.ConnectionResult, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	var projectID uint
	if name != "" {
		project, err := s.project(ctx, name)
		if err != nil {
			return gitrepo.ConnectionResult{}, errors.New("delivery project not found")
		}
		projectID = project.ID
		if input.NodeIDs == nil {
			input.NodeIDs, err = s.projectNodeIDs(ctx, projectID)
			if err != nil {
				return gitrepo.ConnectionResult{}, err
			}
		}
	}
	auth := input.Repository.Authentication
	material := gitrepo.CredentialMaterial{AuthType: gitrepo.AuthNone}
	var err error
	switch auth.Source {
	case gitrepo.CredentialSourceNone:
		if auth.CredentialID != nil || auth.ConnectionID != nil || auth.Credential != nil || auth.Summary != nil || auth.SaveToCenter {
			return gitrepo.ConnectionResult{}, errors.New("no-authentication source cannot include a credential")
		}
	case gitrepo.CredentialSourceCenter:
		if auth.CredentialID == nil || *auth.CredentialID == 0 || auth.ConnectionID != nil || auth.Credential != nil || auth.Summary != nil || auth.SaveToCenter {
			return gitrepo.ConnectionResult{}, errors.New("authentication center credential ID is required")
		}
		if err = s.credentials.AuthorizedForNodes(ctx, *auth.CredentialID, input.NodeIDs); err != nil {
			return gitrepo.ConnectionResult{}, err
		}
		material, err = s.credentials.Material(ctx, *auth.CredentialID)
	case gitrepo.CredentialSourceProject:
		if auth.CredentialID != nil || auth.ConnectionID != nil || auth.Summary != nil {
			return gitrepo.ConnectionResult{}, errors.New("project authentication cannot reference an authentication center credential")
		}
		material, err = s.credentials.PreviewProjectMaterial(ctx, projectID, auth.Credential)
	case gitrepo.CredentialSourceProvider:
		if auth.ConnectionID == nil || *auth.ConnectionID == 0 || auth.CredentialID != nil || auth.Credential != nil || auth.Summary != nil || auth.SaveToCenter {
			return gitrepo.ConnectionResult{}, errors.New("Git provider connection ID is required")
		}
		if s.providers == nil {
			return gitrepo.ConnectionResult{}, errors.New("Git provider service is unavailable")
		}
		material, err = s.providers.ResolveCloneCredential(ctx, *auth.ConnectionID, input.NodeIDs, input.Repository.CloneURL)
	default:
		return gitrepo.ConnectionResult{}, errors.New("authentication source must be none, center, project, or provider")
	}
	if err != nil {
		return gitrepo.ConnectionResult{}, fmt.Errorf("load Git credential: %w", err)
	}
	if err := gitrepo.ValidateRemoteWithOptions(input.Repository, material.AllowHTTP); err != nil {
		return gitrepo.ConnectionResult{}, err
	}
	if err := gitrepo.ValidateCredentialTransportWithOptions(input.Repository.CloneURL, material.AuthType, material.AllowHTTP); err != nil {
		return gitrepo.ConnectionResult{}, err
	}
	if s.git == nil {
		return gitrepo.ConnectionResult{}, errors.New("Git client is unavailable")
	}
	return s.git.TestConnection(ctx, gitrepo.SyncRequest{Repository: input.Repository, Credential: material})
}
