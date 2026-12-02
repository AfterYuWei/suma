package compose

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestReleaseFailureReportsSafeDiagnosticWithPrivateEnvironment(t *testing.T) {
	cases := []struct {
		name, output, reason string
	}{
		{"registry", "Error response from daemon: pull access denied for private-registry", "registry rejected the image pull"},
		{"missing-image", "Error response from daemon: No such image: private-registry/app", "Docker could not find the requested image"},
		{"missing-manifest", "failed to resolve reference: manifest unknown", "Docker could not find the requested image"},
		{"registry-dns", "dial tcp: lookup private-registry: no such host", "Docker could not resolve the registry hostname"},
		{"registry-tls", "tls: failed to verify certificate: x509: certificate signed by unknown authority", "Docker could not verify the registry TLS certificate"},
		{"registry-timeout", `Head "https://private-registry/v2/": context deadline exceeded`, "Docker timed out contacting the registry"},
		{"network", "Error response from daemon: all predefined address pools have been fully subnetted", "Docker could not allocate a subnet for the project network"},
		{"external-network", "network traefik declared as external, but could not be found", "an external Compose network is missing on the target node"},
		{"port", "Error response from daemon: failed to bind host port: address already in use", "a host port is already in use"},
		{"bind", "Error response from daemon: failed to bind host port: cannot assign requested address", "Docker could not bind a host port"},
		{"name", "Error response from daemon: the container name app is already in use by container xyz", "a container name is already in use"},
		{"mount", "Error response from daemon: invalid mount config for type bind: bind source path does not exist", "a container mount is invalid on the target node"},
		{"health", "dependency failed to start: container app is unhealthy", "a container failed its health check"},
		{"timeout", "application not healthy after 2m0s", "Compose timed out waiting for services to become ready"},
		{"exited", "container app exited (1)", "a container exited before the release was ready"},
		{"startup", "Error response from daemon: failed to create task for container: failed to create shim task", "Docker could not start a container on the target node"},
		{"unsupported", "unknown flag: --wait-timeout", "the configured Compose CLI does not support the deployment wait options"},
		{"unknown", "unexpected error", "Compose output has no recognized cause"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			const privateValue = "private-test-environment-value"
			const registryValue = "private-test-registry-token"
			command := filepath.Join(dir, "compose-fixture")
			// Large progress output precedes the final line, which has no trailing newline.
			if err := os.WriteFile(command, []byte("#!/bin/sh\ncat progress\ncat diagnostic >&2\nexit 1\n"), 0700); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(dir, "progress"), []byte(strings.Repeat("progress "+privateValue+"\n", 1000)), 0600); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(dir, "diagnostic"), []byte(tc.output+" ("+privateValue+" "+registryValue+")"), 0600); err != nil {
				t.Fatal(err)
			}
			runner, err := NewRunner(command)
			if err != nil {
				t.Fatal(err)
			}
			spec := ExecutionSpec{ProjectName: "fixture", ProjectDir: dir, Environment: map[string]string{"NACOS_PASSWORD": privateValue}}
			var output strings.Builder
			configured := runner.WithDockerConfig(`{"auths":{"registry.example":{"identitytoken":"` + registryValue + `"}}}`)
			if tc.name == "registry" {
				err = configured.PullRelease(context.Background(), spec, &output)
			} else {
				err = configured.UpRelease(context.Background(), spec, 120, &output)
			}
			if err == nil || !strings.Contains(err.Error(), tc.reason) || !strings.Contains(err.Error(), "exit status 1") {
				t.Fatalf("expected a safe failure reason %q, got %v", tc.reason, err)
			}
			if output.Len() != 0 || strings.Contains(err.Error(), privateValue) || strings.Contains(err.Error(), registryValue) {
				t.Fatal("private Compose output escaped the command runner")
			}
		})
	}
}
