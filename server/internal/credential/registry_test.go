package credential

import (
	"bytes"
	"context"
	"encoding/json"
	"path/filepath"
	"testing"

	"github.com/suma/suma/server/internal/database"
	"github.com/suma/suma/server/internal/secret"
	"github.com/suma/suma/server/internal/testutil"
)

func TestRegistryCredentialLifecycleEncryptsSecrets(t *testing.T) {
	root := t.TempDir()
	db, err := testutil.Open(t)
	if err != nil {
		t.Fatal(err)
	}
	store, err := secret.Open(filepath.Join(root, "secret.key"))
	if err != nil {
		t.Fatal(err)
	}
	service := NewRegistryService(db, store)
	created, err := service.Create(context.Background(), RegistryInput{Name: "production", ServerAddress: "registry.example.com:5000", AuthType: RegistryBasic, Username: "robot", Secret: "secret-value"})
	if err != nil {
		t.Fatal(err)
	}
	var stored database.RegistryCredential
	if err := db.First(&stored, created.ID).Error; err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(stored.SecretCiphertext, []byte("secret-value")) {
		t.Fatal("registry secret was stored in plaintext")
	}
	encoded, _ := json.Marshal(created)
	if bytes.Contains(encoded, []byte("secret-value")) || bytes.Contains(encoded, []byte("SecretCiphertext")) {
		t.Fatalf("response leaked secret: %s", encoded)
	}
	if _, err := service.Update(context.Background(), created.ID, RegistryInput{Name: "production-renamed"}); err != nil {
		t.Fatal(err)
	}
	if err := service.Delete(context.Background(), created.ID); err != nil {
		t.Fatal(err)
	}
}

func TestRegistryCredentialValidation(t *testing.T) {
	invalid := []RegistryInput{
		{Name: "x", ServerAddress: "https://registry.example.com", AuthType: RegistryToken, Secret: "x"},
		{Name: "x", ServerAddress: "registry.example.com/path", AuthType: RegistryToken, Secret: "x"},
		{Name: "x", ServerAddress: "registry.example.com", AuthType: RegistryBasic, Secret: "x"},
		{Name: "x", ServerAddress: "registry.example.com", AuthType: RegistryToken},
	}
	for _, input := range invalid {
		if validateRegistry(input, true) == nil {
			t.Fatalf("input unexpectedly valid: %#v", input)
		}
	}
}

func TestRegistryCredentialGrantsAndRotation(t *testing.T) {
	root := t.TempDir()
	db, err := testutil.Open(t)
	if err != nil {
		t.Fatal(err)
	}
	store, err := secret.Open(filepath.Join(root, "key"))
	if err != nil {
		t.Fatal(err)
	}
	service := NewRegistryService(db, store)
	ctx := context.Background()
	if err := db.Create(&database.Node{ID: "edge", Name: "Edge", ConnectionType: "unix", Endpoint: "unix:///test", Enabled: true}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&database.Node{ID: "backup", Name: "Backup", ConnectionType: "unix", Endpoint: "unix:///backup", Enabled: true}).Error; err != nil {
		t.Fatal(err)
	}
	cred, err := service.Create(ctx, RegistryInput{Name: "reg", ServerAddress: "ghcr.io", AuthType: RegistryBasic, Username: "user", Secret: "private", AuthorizedNodeIDs: []string{"edge"}})
	if err != nil {
		t.Fatal(err)
	}
	if err := service.AuthorizedForNode(ctx, cred.ID, "edge"); err != nil {
		t.Fatal("authorized grant missing")
	}
	grants := []RegistryNodeGrant{{CredentialID: cred.ID, NodeIDs: []string{"backup"}}}
	if err := service.GrantNodes(ctx, append(grants, RegistryNodeGrant{CredentialID: cred.ID, NodeIDs: []string{"missing"}})); err == nil {
		t.Fatal("granted access to a missing node")
	}
	if err := service.AuthorizedForNode(ctx, cred.ID, "backup"); err == nil {
		t.Fatal("failed grant batch left a partial grant")
	}
	for range 2 {
		if err := service.GrantNodes(ctx, grants); err != nil {
			t.Fatal(err)
		}
	}
	for _, nodeID := range []string{"edge", "backup"} {
		if err := service.AuthorizedForNode(ctx, cred.ID, nodeID); err != nil {
			t.Fatalf("grant for %s missing: %v", nodeID, err)
		}
	}
	var stored database.RegistryCredential
	if err := db.First(&stored, cred.ID).Error; err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(stored.SecretCiphertext, cred.SecretCiphertext) || stored.Fingerprint != cred.Fingerprint {
		t.Fatal("adding node grants changed the credential record")
	}
	if _, err := service.Update(ctx, cred.ID, RegistryInput{Secret: "rotated"}); err != nil {
		t.Fatalf("safe rotation: %v", err)
	}
	if err := service.Delete(ctx, cred.ID); err == nil {
		t.Fatal("deleted credential with node grants")
	}
	if _, err := service.Update(ctx, cred.ID, RegistryInput{AuthorizedNodeIDs: []string{}}); err != nil {
		t.Fatalf("grant removal: %v", err)
	}
	if err := service.Delete(ctx, cred.ID); err != nil {
		t.Fatalf("delete after grants removed: %v", err)
	}
}
