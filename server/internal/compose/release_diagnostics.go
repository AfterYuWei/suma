package compose

import (
	"fmt"
	"strings"
)

type ReleaseCommandError struct {
	command string
	cause   error
	Reason  string
}

func (e *ReleaseCommandError) Error() string {
	return fmt.Sprintf("docker compose %s: %v: %s", e.command, e.cause, e.Reason)
}
func (e *ReleaseCommandError) Unwrap() error { return e.cause }

// Keep the end of CLI output in memory. It can contain Compose or registry
// secrets, so only fixed failure descriptions may leave the runner.
type releaseDiagnostic []byte

func (d *releaseDiagnostic) Write(p []byte) (int, error) {
	const limit = 16 << 10
	n := len(p)
	if n >= limit {
		*d = append((*d)[:0], p[n-limit:]...)
	} else {
		if overflow := len(*d) + n - limit; overflow > 0 {
			*d = (*d)[:copy(*d, (*d)[overflow:])]
		}
		*d = append(*d, p...)
	}
	return n, nil
}

func (d releaseDiagnostic) reason() string {
	line := strings.TrimSpace(string(d))
	line = strings.ToLower(line[strings.LastIndexAny(line, "\r\n")+1:])
	switch {
	case strings.Contains(line, "unknown flag: --wait"):
		return "the configured Compose CLI does not support the deployment wait options"
	case strings.Contains(line, "pull access denied"), strings.Contains(line, "unauthorized:"), strings.Contains(line, "401 unauthorized"), strings.Contains(line, "403 forbidden"), strings.Contains(line, "no basic auth credentials"):
		return "registry rejected the image pull"
	case strings.Contains(line, "no such image"), strings.Contains(line, "manifest unknown"), strings.Contains(line, "manifest for ") && strings.Contains(line, " not found"):
		return "Docker could not find the requested image"
	case strings.Contains(line, "cannot connect to the docker daemon"), strings.Contains(line, "error during connect"):
		return "Compose could not connect to the target Docker Engine"
	case strings.Contains(line, "dial tcp") && strings.Contains(line, "no such host"):
		return "Docker could not resolve the registry hostname"
	case strings.Contains(line, "x509:"):
		return "Docker could not verify the registry TLS certificate"
	case strings.Contains(line, "i/o timeout"), strings.Contains(line, "tls handshake timeout"), strings.Contains(line, "client.timeout exceeded"), strings.Contains(line, "context deadline exceeded") && strings.Contains(line, "://"):
		return "Docker timed out contacting the registry"
	case strings.Contains(line, "port is already allocated"), strings.Contains(line, "port") && strings.Contains(line, "address already in use"):
		return "a host port is already in use"
	case strings.Contains(line, "failed to bind host port"):
		return "Docker could not bind a host port"
	case strings.Contains(line, "already in use by container"):
		return "a container name is already in use"
	case strings.Contains(line, "address pools have been fully subnetted"), strings.Contains(line, "non-overlapping ipv4 address pool"), strings.Contains(line, "pool overlaps with other one"):
		return "Docker could not allocate a subnet for the project network"
	case strings.Contains(line, "declared as external, but could not be found"):
		return "an external Compose network is missing on the target node"
	case strings.Contains(line, "external volume") && strings.Contains(line, "not found"):
		return "an external Compose volume is missing on the target node"
	case strings.Contains(line, "invalid mount config"), strings.Contains(line, "bind source path does not exist"):
		return "a container mount is invalid on the target node"
	case strings.Contains(line, "application not healthy after"), strings.Contains(line, "timeout waiting for dependencies"):
		return "Compose timed out waiting for services to become ready"
	case strings.Contains(line, "container ") && strings.Contains(line, " is unhealthy"):
		return "a container failed its health check"
	case strings.Contains(line, "container ") && strings.Contains(line, " exited ("):
		return "a container exited before the release was ready"
	case strings.Contains(line, "failed to create task for container"), strings.Contains(line, "failed to start container"):
		return "Docker could not start a container on the target node"
	case strings.Contains(line, "error response from daemon"):
		return "the target Docker Engine rejected the request"
	default:
		return "Compose output has no recognized cause"
	}
}
