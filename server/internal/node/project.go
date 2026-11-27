package node

import (
	"context"

	"github.com/suma/suma/server/internal/compose"
	"github.com/suma/suma/server/internal/network"
)

func (s *Service) InspectComposeNamespace(ctx context.Context, nodeID, name string) (compose.RuntimeProjectSnapshot, error) {
	runtime, err := s.Runtime(ctx, nodeID)
	if err != nil {
		return compose.RuntimeProjectSnapshot{}, err
	}
	return runtime.InspectComposeNamespace(ctx, name)
}

func (s *Service) ListComposeNetworks(ctx context.Context, nodeID string) ([]network.Resource, error) {
	runtime, err := s.Runtime(ctx, nodeID)
	if err != nil {
		return nil, err
	}
	return runtime.ListNetworks(ctx)
}
