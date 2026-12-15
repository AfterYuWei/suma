//go:build !linux && unix

package monitor

import "syscall"

func applyReleaseInfo(*Host) {}

func fillPlatformHost(dataPath string, host *Host) {
	var stat syscall.Statfs_t
	if syscall.Statfs(dataPath, &stat) == nil && stat.Bsize > 0 {
		host.DiskTotal = stat.Blocks * uint64(stat.Bsize)
		host.DiskUsed = (stat.Blocks - stat.Bavail) * uint64(stat.Bsize)
	}
}

func (s *Service) systemStats() SystemStats {
	return SystemStats{}
}
