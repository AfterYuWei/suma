package deployment

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/suma/suma/server/internal/compose"
	"github.com/suma/suma/server/internal/network"
)

// ValidateExternalNetworks checks only networks referenced by services in the
// rendered snapshot. Compose creates project-owned networks during up.
func ValidateExternalNetworks(ctx context.Context, target compose.Target, rendered string, environment map[string]string, list func(context.Context, string) ([]network.Resource, error)) error {
	var model struct {
		Services map[string]struct {
			Networks map[string]json.RawMessage `json:"networks"`
		} `json:"services"`
		Networks map[string]struct {
			Name     string `json:"name"`
			External bool   `json:"external"`
		} `json:"networks"`
	}
	if err := json.Unmarshal([]byte(rendered), &model); err != nil {
		return errors.New("cannot read external networks from the rendered Compose configuration")
	}
	required := map[string]bool{}
	for _, service := range model.Services {
		for key := range service.Networks {
			if model.Networks[key].External {
				required[key] = true
			}
		}
	}
	if len(required) == 0 {
		return nil
	}
	node := target.NodeName
	if node == "" {
		node = target.NodeID
	}
	if list == nil {
		return fmt.Errorf("cannot check external Docker networks on node %q", node)
	}
	networks, err := list(ctx, target.NodeID)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return fmt.Errorf("cannot list Docker networks on node %q: check the node connection and try again", node)
	}
	available := map[string]bool{}
	for _, row := range networks {
		available[row.Name] = true
		available[row.ID] = true
	}
	var missing []string
	for key := range required {
		name := model.Networks[key].Name
		if name == "" {
			name = key
		}
		if !available[name] {
			missing = append(missing, key)
		}
	}
	if len(missing) == 0 {
		return nil
	}
	slices.Sort(missing)
	// Display the resource name from the same redacted view used for release
	// previews, since Compose can interpolate an environment value into it.
	safe, err := RedactConfiguration(rendered, environment)
	if err != nil {
		return fmt.Errorf("node %q is missing required external Docker networks", node)
	}
	var display struct {
		Networks map[string]struct{ Name string } `json:"networks"`
	}
	if err := json.Unmarshal([]byte(safe), &display); err != nil {
		return fmt.Errorf("node %q is missing required external Docker networks", node)
	}
	for index, key := range missing {
		name := display.Networks[key].Name
		if name == "" {
			name = key
		}
		missing[index] = fmt.Sprintf("%q", name)
	}
	return fmt.Errorf("node %q is missing required external Docker networks: %s. Make the networks available on that node or update the network names in Compose", node, strings.Join(missing, ", "))
}
