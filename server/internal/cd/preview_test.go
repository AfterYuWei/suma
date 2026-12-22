package cd

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"gorm.io/gorm"
)

func TestDeliveryPreviewReturnsRedactedConfigurationAndSourceFiles(t *testing.T) {
	h := newCDHarness(t, ModeManual)
	ctx := context.Background()

	if _, err := h.service.Preview(ctx, h.project.Name, "local"); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("expected not found before first sync, got %v", err)
	}

	if err := os.WriteFile(filepath.Join(h.git.revision.WorktreePath, ".env"), []byte("APP_ENV=production\nREPO_SECRET=repo-only-value\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	configuration, err := h.service.GetConfiguration(ctx, h.project.Name)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := h.service.Configure(ctx, h.project.Name, ConfigureInput{
		Repository:          configuration.Repository,
		ReconcileMode:       ModeManual,
		SyncIntervalSeconds: 300,
		DeploymentTimeout:   60,
		Environment: []EnvironmentVariable{
			{Name: "API_TOKEN", Value: environmentValue("manual-preview-secret")},
		},
	}); err != nil {
		t.Fatal(err)
	}
	h.runner.SetRendered(`{"services":{"app":{"image":"example/app:1","environment":{"API_TOKEN":"manual-preview-secret","PUBLIC":"ok"}}}}`)

	syncTask, err := h.service.Sync(ctx, h.project.Name, "manual", Actor{Name: "tester"})
	if err != nil {
		t.Fatal(err)
	}
	waitTask(t, h.db, syncTask.ID, "success")

	candidate, err := h.service.Preview(ctx, h.project.Name, "local")
	if err != nil {
		t.Fatalf("candidate preview failed: %v", err)
	}
	if candidate.Applied {
		t.Fatal("expected unapplied candidate preview before deploy")
	}
	if candidate.CommitSHA != h.git.revision.CommitSHA {
		t.Fatalf("unexpected commit sha: %q", candidate.CommitSHA)
	}
	if len(candidate.Files) != 1 || candidate.Files[0].Path != "compose.yml" || !strings.Contains(candidate.Files[0].Content, "services:") {
		t.Fatalf("unexpected source files: %#v", candidate.Files)
	}
	if !strings.Contains(candidate.RepositoryEnvironment, "APP_ENV=production") {
		t.Fatalf("missing repository environment: %q", candidate.RepositoryEnvironment)
	}
	if len(candidate.Environment) != 1 || candidate.Environment[0].Name != "API_TOKEN" || !candidate.Environment[0].HasValue || candidate.Environment[0].Value != nil {
		t.Fatalf("unexpected environment summary: %#v", candidate.Environment)
	}
	rawCandidate, _ := json.Marshal(candidate)
	if strings.Contains(string(rawCandidate), "manual-preview-secret") {
		t.Fatal("preview leaked manual secret value")
	}
	if !strings.Contains(candidate.Compose, `"PUBLIC": "ok"`) {
		t.Fatalf("expected non-secret field preserved in rendered compose: %s", candidate.Compose)
	}

	release := syncAndDeploy(t, h)
	applied, err := h.service.Preview(ctx, h.project.Name, "local")
	if err != nil {
		t.Fatalf("applied preview failed: %v", err)
	}
	if !applied.Applied || applied.ReleaseID != release.ID || applied.RecordID == 0 {
		t.Fatalf("expected applied preview for deployed node, got %#v", applied)
	}
	rawApplied, _ := json.Marshal(applied)
	if strings.Contains(string(rawApplied), "manual-preview-secret") {
		t.Fatal("applied preview leaked manual secret value")
	}
}
