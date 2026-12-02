#!/bin/sh
# fetch.sh <url> <sha256> <file>: a pinned release file, downloaded, checked, and kept only when it matches (#2755).
# A failed download, a GitHub 500 or 504 among them, is tried again every 10 s for 5 minutes: GitHub has answered
# 500 for over a minute on end (#374), which curl's doubling backoff from 1 s, 7 tries in all, did not outlast. Each
# try ends after 5 minutes too, so a stalled one is tried again. With GH_TOKEN set, a https://github.com/ URL is
# fetched with it; it goes to no other host, as curl sends no Authorization header across GitHub's redirect to its
# download host. CI's one way to fetch a release: pack (the Makefile's pack-fetch), gitleaks, golangci-lint, lychee,
# oras, helm and kind's binaries and manifests.
set -eu
url=$1 sum=$2 file=$3
set --
case $url in https://github.com/*) if [ -n "${GH_TOKEN:-}" ]; then set -- -H "Authorization: Bearer $GH_TOKEN"; fi ;; esac
rm -f "$file.part"
if ! curl -sSfL --retry 30 --retry-delay 10 --retry-max-time 300 --retry-all-errors --max-time 300 "$@" -o "$file.part" "$url"; then
  echo "fetch.sh: $url did not download in 5 minutes of tries" >&2
  exit 1
fi
if ! echo "$sum  $file.part" | sha256sum -c - >/dev/null; then
  echo "fetch.sh: $url is not the pinned file (sha256 $sum)" >&2
  rm -f "$file.part"
  exit 1
fi
mv "$file.part" "$file"
