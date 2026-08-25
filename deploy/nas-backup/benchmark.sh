#!/bin/sh
set -eu

test_file=/nas/.ai-platform-throughput-test.bin
trap 'rm -f "$test_file"' EXIT

echo "WRITE"
dd if=/dev/zero of="$test_file" bs=8M count=128 conv=fsync
echo "READ"
dd if="$test_file" of=/dev/null bs=8M
