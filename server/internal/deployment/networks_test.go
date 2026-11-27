package deployment

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/suma/suma/server/internal/compose"
	"github.com/suma/suma/server/internal/network"
)

func TestValidateExternalNetworksChecksRenderedNamesOnTarget(t *testing.T) {
	target := compose.Target{NodeID: "huawei", NodeName: "HuaWeiCloud"}
	rendered := `{
		"services":{"app":{"networks":{"ingress":null,"default":null}}},
		"networks":{
			"ingress":{"name":"traefik","external":true},
			"default":{"name":"app_default"},
			"unused":{"name":"unused_proxy","external":true}
		}
	}`
	lookup := func(_ context.Context, id string) ([]network.Resource, error) {
		if id != target.NodeID {
			t.Fatalf("queried wrong Docker node: %q", id)
		}
		return []network.Resource{{Name: "caddy"}}, nil
	}
	err := ValidateExternalNetworks(context.Background(), target, rendered, nil, lookup)
	if err == nil || !strings.Contains(err.Error(), `"HuaWeiCloud"`) || !strings.Contains(err.Error(), `"traefik"`) || strings.Contains(err.Error(), "unused_proxy") || strings.Contains(err.Error(), "app_default") {
		t.Fatalf("unexpected preflight result: %v", err)
	}
	lookup = func(context.Context, string) ([]network.Resource, error) {
		return []network.Resource{{Name: "traefik"}}, nil
	}
	if err := ValidateExternalNetworks(context.Background(), target, rendered, nil, lookup); err != nil {
		t.Fatal(err)
	}
	if err := ValidateExternalNetworks(context.Background(), target, `{"networks":{"unused":{"external":true}}}`, nil, nil); err != nil {
		t.Fatalf("unused resources should not require a network lookup: %v", err)
	}
}

func TestValidateExternalNetworksKeepsSensitiveValuesPrivate(t *testing.T) {
	const private = "private-test-value"
	ctx := context.Background()
	target := compose.Target{NodeID: "remote"}
	rendered := `{"services":{"app":{"environment":{"PASSWORD":"` + private + `"},"networks":{"proxy":null}}},"networks":{"proxy":{"name":"` + private + `","external":true}}}`
	err := ValidateExternalNetworks(ctx, target, rendered, nil, func(context.Context, string) ([]network.Resource, error) { return nil, nil })
	if err == nil || strings.Contains(err.Error(), private) || !strings.Contains(err.Error(), "[redacted]") {
		t.Fatalf("unsafe network diagnostic: %v", err)
	}
	err = ValidateExternalNetworks(ctx, target, rendered, nil, func(context.Context, string) ([]network.Resource, error) { return nil, errors.New(private) })
	if err == nil || strings.Contains(err.Error(), private) || !strings.Contains(err.Error(), "check the node connection") {
		t.Fatalf("lookup failure should be reported separately: %v", err)
	}
}
