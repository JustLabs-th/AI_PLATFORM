//go:build linux

package main

import "syscall"

func diskUsage(path string) (uint64, uint64) {
	var stat syscall.Statfs_t
	if syscall.Statfs(path, &stat) != nil {
		return 0, 0
	}
	total := stat.Blocks * uint64(stat.Bsize)
	used := (stat.Blocks - stat.Bavail) * uint64(stat.Bsize)
	return used, total
}
