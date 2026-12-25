package notification

import (
	"slices"
	"testing"
)

func TestNormalizeInboxCategory(t *testing.T) {
	cases := []struct {
		in   string
		want string
		ok   bool
	}{
		{"", "", true},
		{"all", "", true},
		{"container", "containers", true},
		{"containers", "containers", true},
		{"node", "nodes", true},
		{"nodes", "nodes", true},
		{"delivery", "delivery", true},
		{"image", "images", true},
		{"images", "images", true},
		{"security", "security", true},
		{"cleanup", "cleanup", true},
		{"task", "tasks", true},
		{"tasks", "tasks", true},
		{"notification", "notifications", true},
		{"notifications", "notifications", true},
		{"unknown", "", false},
	}
	for _, tc := range cases {
		got, ok := NormalizeInboxCategory(tc.in)
		if got != tc.want || ok != tc.ok {
			t.Fatalf("NormalizeInboxCategory(%q) = (%q, %v), want (%q, %v)", tc.in, got, ok, tc.want, tc.ok)
		}
	}
}

func TestCatalogInboxSearchAndCategoryHelpers(t *testing.T) {
	secTypes := catalogTypesForCategory("security")
	if !slices.Contains(secTypes, "auth.new_ip") || slices.Contains(secTypes, "container.oom") {
		t.Fatalf("unexpected security types: %v", secTypes)
	}
	zhMatches := catalogTypesMatchingSearch("容器 oom")
	if !slices.Contains(zhMatches, "container.oom") {
		t.Fatalf("expected container.oom in zh matches: %v", zhMatches)
	}
	enMatches := catalogTypesMatchingSearch("out of memory")
	// Catalog title_en is "Container OOM"
	if len(enMatches) != 0 {
		t.Fatalf("unexpected en matches: %v", enMatches)
	}
	enOOM := catalogTypesMatchingSearch("container oom")
	if !slices.Contains(enOOM, "container.oom") {
		t.Fatalf("expected container.oom in en matches: %v", enOOM)
	}
	if got := escapeLike(`a%b_c\d`); got != `a\%b\_c\\d` {
		t.Fatalf("escapeLike = %q", got)
	}
}
