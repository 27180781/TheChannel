package main

import (
	"net/http/httptest"
	"testing"
	"time"
)

func coOwnerChannel(until time.Time, co ...string) *ChannelData {
	return &ChannelData{Slug: "news", OwnerEmail: "creator@x.com", CoOwnersUntil: until, CoOwners: co}
}

func TestCoOwnerLapsed(t *testing.T) {
	future, past := time.Now().Add(time.Hour), time.Now().Add(-time.Hour)
	if coOwnerLapsed(coOwnerChannel(future, "a@x.com"), "a@x.com") {
		t.Fatal("an extra owner under a paid add-on is an owner")
	}
	if !coOwnerLapsed(coOwnerChannel(past, "a@x.com"), "a@x.com") {
		t.Fatal("an extra owner whose add-on ran out acts as a moderator")
	}
	if coOwnerLapsed(coOwnerChannel(past, "a@x.com"), "creator@x.com") {
		t.Fatal("the creator is never on the list")
	}
	if coOwnerLapsed(coOwnerChannel(past), "b@x.com") {
		t.Fatal("an owner a super admin set by hand is not touched")
	}
}

func TestParseCoOwnerList(t *testing.T) {
	got := parseCoOwnerList(" B@x.com,a@x.com,,b@x.com ")
	if len(got) != 2 || got[0] != "a@x.com" || got[1] != "b@x.com" {
		t.Fatalf("got %v", got)
	}
	if len(parseCoOwnerList("")) != 0 {
		t.Fatal("empty is no one")
	}
}

func TestApplyChannelRoleChangesCoOwners(t *testing.T) {
	users := []User{
		{Email: "creator@x.com", ChannelRoles: map[string]ChannelRole{"news": RoleOwner}},
		{Email: "co@x.com", ChannelRoles: map[string]ChannelRole{"news": RoleOwner}},
		{Email: "other@x.com", ChannelRoles: map[string]ChannelRole{"news": RoleOwner}},
	}
	changes := []channelUserChange{
		{Email: "new@x.com", Role: RoleOwner},
		{Email: "co@x.com", Role: ""},
		{Email: "other@x.com", Role: ""},
	}
	out := applyChannelRoleChanges("news", changes, false,
		map[string]bool{"new@x.com": true}, map[string]bool{"co@x.com": true})(users)
	roles := map[string]ChannelRole{}
	for _, u := range out {
		roles[u.Email] = u.ChannelRoles["news"]
	}
	if roles["new@x.com"] != RoleOwner {
		t.Fatal("a granted email becomes owner")
	}
	if roles["co@x.com"] != "" {
		t.Fatal("the creator may remove a co-owner")
	}
	if roles["other@x.com"] != RoleOwner {
		t.Fatal("an owner not on the list stays untouched")
	}

	// Without the add-on's grants, an owner still cannot promote anyone.
	out = applyChannelRoleChanges("news", []channelUserChange{{Email: "z@x.com", Role: RoleOwner}}, false)(users)
	for _, u := range out {
		if u.Email == "z@x.com" {
			t.Fatal("no grant, no owner")
		}
	}
}

func none(string) bool { return false }

func TestCoOwnerPlan(t *testing.T) {
	future, past := time.Now().Add(time.Hour), time.Now().Add(-time.Hour)
	add := []channelUserChange{{Email: "new@x.com", Role: RoleOwner}}

	// The add-on is not in force: refused with 402.
	w := httptest.NewRecorder()
	if _, _, ok := coOwnerPlanFor(w, "creator@x.com", coOwnerChannel(past), add, none); ok || w.Code != 402 {
		t.Fatalf("lapsed add-on: ok=%v code=%d", ok, w.Code)
	}
	// Not the creator: refused with 403.
	w = httptest.NewRecorder()
	if _, _, ok := coOwnerPlanFor(w, "co@x.com", coOwnerChannel(future, "co@x.com"), add, none); ok || w.Code != 403 {
		t.Fatalf("not the creator: ok=%v code=%d", ok, w.Code)
	}
	// The creator, add-on in force: granted.
	w = httptest.NewRecorder()
	g, _, ok := coOwnerPlanFor(w, "creator@x.com", coOwnerChannel(future), add, none)
	if !ok || !g["new@x.com"] {
		t.Fatalf("creator with add-on: ok=%v granted=%v", ok, g)
	}
	// A fourth extra owner is refused.
	w = httptest.NewRecorder()
	if _, _, ok := coOwnerPlanFor(w, "creator@x.com", coOwnerChannel(future, "a@x.com", "b@x.com", "c@x.com"), add, none); ok || w.Code != 400 {
		t.Fatalf("fourth owner: ok=%v code=%d", ok, w.Code)
	}
	// The screen re-sends every owner row: an owner set by hand is no grant,
	// and needs neither the add-on nor the creator.
	w = httptest.NewRecorder()
	g, _, ok = coOwnerPlanFor(w, "co@x.com", coOwnerChannel(past), []channelUserChange{{Email: "hand@x.com", Role: RoleOwner}},
		func(e string) bool { return e == "hand@x.com" })
	if !ok || len(g) != 0 {
		t.Fatalf("re-sent owner row: ok=%v granted=%v", ok, g)
	}
	// Removing a co-owner works for the creator even after the add-on ran out.
	w = httptest.NewRecorder()
	_, touch, ok := coOwnerPlanFor(w, "creator@x.com", coOwnerChannel(past, "a@x.com"), []channelUserChange{{Email: "a@x.com", Role: ""}}, none)
	if !ok || !touch["a@x.com"] {
		t.Fatalf("remove after lapse: ok=%v touchable=%v", ok, touch)
	}
}
