package main

import (
	"encoding/json"
	"net/http"
)

// buildVersion is the commit this binary was built from, stamped by the
// deploy workflow with -ldflags "-X main.buildVersion=<sha>". A green deploy
// job only means the release was uploaded to CapRover, whose build can still
// fail out of sight, so the live site is checked against this instead.
var buildVersion = "dev"

func getVersion(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	json.NewEncoder(w).Encode(map[string]string{"version": buildVersion})
}
