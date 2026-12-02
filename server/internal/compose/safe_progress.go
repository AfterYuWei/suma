package compose

import (
	"regexp"
	"strings"
)

var composeImageProgress = regexp.MustCompile(`^(Image\s+)?(\S+)\s+(Pulling|Pulled|Skipped|Error|Warning)(?:\s|$)`)
var composeResourceProgress = regexp.MustCompile(`^(Container|Network|Volume)\s+(\S+)\s+(Creating|Created|Recreating|Recreated|Starting|Started|Running|Waiting|Healthy|Stopping|Stopped|Removing|Removed|Restarting|Exited|Error)(?:\s|$)`)

// Build progress from known Compose stages and literal configuration names.
// A diagnostic suffix or interpolated identifier could contain an unknown value.
func safeComposeProgress(document any) func(string) string {
	config, _ := document.(map[string]any)
	services, _ := config["services"].(map[string]any)
	images := make(map[string]bool, len(services))
	containers := make(map[string]bool, len(services))
	for _, raw := range services {
		service, _ := raw.(map[string]any)
		if image, ok := service["image"].(string); ok && !strings.Contains(image, "$") {
			images[image] = true
		}
		if name, ok := service["container_name"].(string); ok && !strings.Contains(name, "$") {
			containers[name] = true
		}
	}
	layerStages := map[string]bool{}
	return func(line string) string {
		if match := composeLayerOutput.FindStringSubmatch(line); match != nil {
			stage := match[2]
			if layerStages[stage] {
				return ""
			}
			layerStages[stage] = true
			return "Image layer status: " + stage
		}
		if match := composeResourceProgress.FindStringSubmatch(line); match != nil {
			name := "[redacted]"
			if match[1] == "Container" && containers[match[2]] {
				name = match[2]
			}
			return match[1] + " " + name + " " + match[3]
		}
		if match := composeImageProgress.FindStringSubmatch(line); match != nil {
			name := match[2]
			if match[1] == "" {
				if _, ok := services[name]; ok {
					return name + " " + match[3]
				}
			}
			if !images[name] {
				name = "[redacted]"
			}
			return "Image " + name + " " + match[3]
		}
		return ""
	}
}
