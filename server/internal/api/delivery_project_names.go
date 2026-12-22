package api

import (
	"context"

	projectdomain "github.com/suma/suma/server/internal/project"
)

func annotateDeliveryProjectNames(ctx context.Context, deps Dependencies, nodeID string, rows ...*projectdomain.Summary) error {
	if deps.CD == nil || len(rows) == 0 {
		return nil
	}
	names, err := deps.CD.RuntimeProjectNames(ctx, nodeID)
	if err != nil {
		return err
	}
	for _, row := range rows {
		if !row.Managed && row.Backend == projectdomain.BackendCompose {
			row.DeliveryProjectName = names[row.NativeName]
			if row.DeliveryProjectName != "" {
				row.DeploymentMode = projectdomain.DeploymentCD
				row.Source = "managed"
				row.Capabilities = []projectdomain.Capability{
					projectdomain.CapabilityView,
					projectdomain.CapabilityServices,
					projectdomain.CapabilityLogs,
				}
			}
		}
	}
	return nil
}

func isDeliveryManagedProject(ctx context.Context, deps Dependencies, nodeID, nativeName string) (bool, error) {
	if deps.CD == nil || nativeName == "" {
		return false, nil
	}
	names, err := deps.CD.RuntimeProjectNames(ctx, nodeID)
	if err != nil {
		return false, err
	}
	return names[nativeName] != "", nil
}
