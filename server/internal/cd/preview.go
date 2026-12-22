package cd

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"

	"github.com/suma/suma/server/internal/database"
	"github.com/suma/suma/server/internal/deployment"
	"gorm.io/gorm"
)

type SourceFile struct {
	Path    string `json:"path"`
	Content string `json:"content"`
}

type Preview struct {
	RecordID              uint                  `json:"record_id"`
	ReleaseID             uint                  `json:"release_id"`
	CommitSHA             string                `json:"commit_sha"`
	Applied               bool                  `json:"applied"`
	Compose               string                `json:"compose"`
	Files                 []SourceFile          `json:"files"`
	RepositoryEnvironment string                `json:"repository_environment"`
	Environment           []EnvironmentVariable `json:"environment"`
}

// Preview returns a read-only, secret-redacted configuration view for a delivery
// project, scoped to a node's active deployment when nodeID is provided.
func (s *Service) Preview(ctx context.Context, name, nodeID string) (Preview, error) {
	project, err := s.project(ctx, name)
	if err != nil {
		return Preview{}, err
	}
	record, release, applied, err := s.previewSnapshot(ctx, project, nodeID)
	if err != nil {
		return Preview{}, err
	}

	envCiphertext := release.EnvironmentCiphertext
	worktree := release.WorktreePath
	composeFilesJSON := release.ComposeFilesJSON
	envFile := release.EnvironmentFile
	if record != nil {
		envCiphertext = record.EnvironmentCiphertext
		if record.WorktreePath != "" {
			worktree = record.WorktreePath
		}
		if record.ComposeFilesJSON != "" {
			composeFilesJSON = record.ComposeFilesJSON
		}
		if record.WorktreePath != "" || record.EnvironmentFile != "" {
			envFile = record.EnvironmentFile
		}
	}

	envSummary, err := s.environmentSummary(envCiphertext)
	if err != nil {
		return Preview{}, err
	}
	envValues, err := s.decryptEnvironment(envCiphertext)
	if err != nil {
		return Preview{}, err
	}

	result := Preview{
		ReleaseID:   release.ID,
		CommitSHA:   release.CommitSHA,
		Applied:     applied,
		Files:       []SourceFile{},
		Environment: envSummary,
	}
	if record != nil {
		result.RecordID = record.ID
	}

	var rendered string
	if record != nil && record.ImagesPinned && len(record.FrozenInputCiphertext) > 0 {
		if frozen, err := s.frozenInput(*record); err == nil {
			if nodeID != "" && frozen.Nodes[nodeID].Rendered != "" {
				rendered = frozen.Nodes[nodeID].Rendered
			} else {
				nodeIDs := make([]string, 0, len(frozen.Nodes))
				for id := range frozen.Nodes {
					nodeIDs = append(nodeIDs, id)
				}
				sort.Strings(nodeIDs)
				for _, id := range nodeIDs {
					if frozen.Nodes[id].Rendered != "" {
						rendered = frozen.Nodes[id].Rendered
						break
					}
				}
			}
		}
	}

	var composeFiles []string
	if composeFilesJSON != "" {
		if err := json.Unmarshal([]byte(composeFilesJSON), &composeFiles); err != nil {
			return Preview{}, fmt.Errorf("decode release Compose files: %w", err)
		}
	}

	var worktreeErr error
	if worktree != "" && len(composeFiles) > 0 {
		spec, err := deployment.ResolveSpec(runtimeName(project), worktree, composeFiles, envFile)
		if err != nil {
			worktreeErr = err
		} else if err := deployment.ValidateComposeSources(spec, worktree); err != nil {
			worktreeErr = err
		} else {
			spec.Environment = envValues
			for i, file := range spec.Files {
				raw, err := deployment.ReadDeploymentFile(file)
				if err != nil {
					worktreeErr = err
					break
				}
				result.Files = append(result.Files, SourceFile{
					Path:    composeFiles[i],
					Content: string(raw),
				})
			}
			if worktreeErr == nil {
				envPath := filepath.Join(spec.ProjectDir, ".env")
				if len(spec.EnvFiles) > 0 {
					envPath = spec.EnvFiles[0]
				}
				if raw, err := deployment.ReadDeploymentFile(envPath); err == nil {
					result.RepositoryEnvironment = string(raw)
				} else if !os.IsNotExist(err) {
					worktreeErr = err
				}
			}
			if worktreeErr == nil && rendered == "" && s.compose != nil {
				if value, err := s.compose.Render(ctx, spec, io.Discard); err == nil && value != "" {
					rendered = value
				}
			}
		}
	}

	if rendered != "" {
		redacted, err := deployment.RedactConfiguration(rendered, envValues)
		if err != nil {
			return Preview{}, err
		}
		result.Compose = redacted
	} else if len(result.Files) > 0 {
		result.Compose = result.Files[0].Content
	} else if worktreeErr != nil {
		return Preview{}, worktreeErr
	}

	return result, nil
}

func (s *Service) previewSnapshot(ctx context.Context, project database.DeliveryProject, nodeID string) (*database.DeliveryRecord, database.DeliveryRelease, bool, error) {
	if nodeID != "" {
		var state database.DeliveryTargetState
		err := s.db.WithContext(ctx).Where("project_id = ? AND node_id = ?", project.ID, nodeID).First(&state).Error
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, database.DeliveryRelease{}, false, err
		}
		if err == nil {
			if state.ActiveRecordID != nil {
				var record database.DeliveryRecord
				if err := s.db.WithContext(ctx).Where("id = ? AND project_id = ?", *state.ActiveRecordID, project.ID).First(&record).Error; err == nil {
					var release database.DeliveryRelease
					if err := s.db.WithContext(ctx).Where("id = ? AND project_id = ?", record.ReleaseID, project.ID).First(&release).Error; err == nil {
						return &record, release, true, nil
					}
				}
			}
			if state.ActiveReleaseID != nil {
				var release database.DeliveryRelease
				if err := s.db.WithContext(ctx).Where("id = ? AND project_id = ?", *state.ActiveReleaseID, project.ID).First(&release).Error; err == nil {
					var record *database.DeliveryRecord
					if release.LatestRecordID != nil {
						var row database.DeliveryRecord
						if s.db.WithContext(ctx).Where("id = ? AND project_id = ?", *release.LatestRecordID, project.ID).First(&row).Error == nil {
							record = &row
						}
					}
					return record, release, true, nil
				}
			}
		}
	}

	if project.ActiveReleaseID != nil {
		var release database.DeliveryRelease
		if err := s.db.WithContext(ctx).Where("id = ? AND project_id = ?", *project.ActiveReleaseID, project.ID).First(&release).Error; err == nil {
			var record *database.DeliveryRecord
			if release.LatestRecordID != nil {
				var row database.DeliveryRecord
				if s.db.WithContext(ctx).Where("id = ? AND project_id = ?", *release.LatestRecordID, project.ID).First(&row).Error == nil {
					record = &row
				}
			}
			return record, release, nodeID == "", nil
		}
	}

	var release database.DeliveryRelease
	if err := s.db.WithContext(ctx).Where("project_id = ?", project.ID).Order("id DESC").First(&release).Error; err != nil {
		return nil, database.DeliveryRelease{}, false, err
	}
	var record *database.DeliveryRecord
	if release.LatestRecordID != nil {
		var row database.DeliveryRecord
		if s.db.WithContext(ctx).Where("id = ? AND project_id = ?", *release.LatestRecordID, project.ID).First(&row).Error == nil {
			record = &row
		}
	}
	return record, release, false, nil
}
