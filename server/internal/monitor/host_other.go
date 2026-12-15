//go:build !unix

package monitor

func applyReleaseInfo(*Host) {}

func fillPlatformHost(string, *Host) {}

func (s *Service) systemStats() SystemStats {
	return SystemStats{}
}
