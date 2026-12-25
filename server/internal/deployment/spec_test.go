package deployment

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestResolveSpecAndReadRepositoryEnvironmentMultipleFiles(t *testing.T) {
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "env"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "compose.yml"), []byte("services:\n  app:\n    image: nginx:alpine\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "env/base.env"), []byte("FOO=base\nONLY_BASE=1\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "env/prod.env"), []byte("FOO=prod\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	spec, err := ResolveSpec("demo", dir, []string{"compose.yml"}, "env/base.env", "env/prod.env")
	if err != nil {
		t.Fatalf("ResolveSpec: %v", err)
	}
	if len(spec.EnvFiles) != 2 || !strings.HasSuffix(spec.EnvFiles[0], filepath.Join("env", "base.env")) || !strings.HasSuffix(spec.EnvFiles[1], filepath.Join("env", "prod.env")) {
		t.Fatalf("unexpected EnvFiles order: %+v", spec.EnvFiles)
	}
	content, err := ReadRepositoryEnvironment(spec, []string{"env/base.env", "env/prod.env"})
	if err != nil {
		t.Fatalf("ReadRepositoryEnvironment: %v", err)
	}
	if !strings.Contains(content, "# env/base.env\nFOO=base") || !strings.Contains(content, "# env/prod.env\nFOO=prod") {
		t.Fatalf("unexpected merged preview content:\n%s", content)
	}
}
