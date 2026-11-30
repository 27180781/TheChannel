package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

// Who saw a post and who joined: recorded for signed-in readers only, never
// for staff, and readable by moderators and up only.

const (
	mvOwner  = "mv-owner@example.com"
	mvWriter = "mv-writer@example.com"
	mvReader = "mv-reader@example.com"
	mvOther  = "mv-other@example.com"
)

func newMessageViewersFixture(t *testing.T, slug string) {
	t.Helper()
	ctx := testCtx(t)
	useTestSessionStore(t)
	seedChannel(t, ctx, slug, Settings{})
	seedMessages(t, ctx, slug, 2, func(int) bool { return false })
	privilegesUsers.Store(mvOwner, User{Email: mvOwner, ChannelRoles: map[string]ChannelRole{slug: RoleOwner}})
	privilegesUsers.Store(mvWriter, User{Email: mvWriter, ChannelRoles: map[string]ChannelRole{slug: RoleWriter}})
	t.Cleanup(func() {
		privilegesUsers.Delete(mvOwner)
		privilegesUsers.Delete(mvWriter)
	})
}

func markSeenAs(t *testing.T, slug, email string, ids ...int64) int {
	t.Helper()
	raw, _ := json.Marshal(map[string]any{"ids": ids})
	r := requestAs(t, Session{ID: email, Email: email}, slug, http.MethodPost, "/api/channel/"+slug+"/messages/seen", bytes.NewReader(raw), nil)
	rec := httptest.NewRecorder()
	markMessagesSeen(rec, r)
	return rec.Code
}

type viewersAnswer struct {
	Viewers []namedReader `json:"viewers"`
}

func viewersAs(t *testing.T, slug, email, id string) (int, viewersAnswer) {
	t.Helper()
	r := requestAs(t, Session{ID: email, Email: email}, slug, http.MethodGet, "/api/channel/"+slug+"/admin/messages/"+id+"/viewers", nil, map[string]string{"id": id})
	rec := httptest.NewRecorder()
	protectedWithChannelRole(RoleModerator, getMessageViewers)(rec, r)
	var out viewersAnswer
	if rec.Code == http.StatusOK {
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatalf("decode: %v", err)
		}
	}
	return rec.Code, out
}

// The recording runs in the background; wait for it instead of sleeping blind.
func waitForViewers(t *testing.T, slug, id string, want int) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if n, _ := rdb.ZCard(testCtx(t), messageViewersKey(slug, id)).Result(); int(n) >= want {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("viewers of %s/%s never reached %d", slug, id, want)
}

func TestMessageViewersRecordsReadersNotStaff(t *testing.T) {
	slug := "mv-test-record"
	newMessageViewersFixture(t, slug)

	if got := markSeenAs(t, slug, mvReader, 1, 999); got != http.StatusNoContent {
		t.Fatalf("reader seen: got %d", got)
	}
	if got := markSeenAs(t, slug, mvWriter, 1); got != http.StatusNoContent {
		t.Fatalf("writer seen: got %d", got)
	}
	waitForViewers(t, slug, "1", 1)
	// Let a stray staff write land, if it were (wrongly) going to.
	time.Sleep(100 * time.Millisecond)

	code, out := viewersAs(t, slug, mvOwner, "1")
	if code != http.StatusOK {
		t.Fatalf("owner reads viewers: got %d", code)
	}
	if len(out.Viewers) != 1 || out.Viewers[0].Email != mvReader || out.Viewers[0].At == 0 {
		t.Fatalf("viewers of post 1: %+v", out.Viewers)
	}
	// An id the channel does not have creates nothing.
	if n, _ := rdb.Exists(testCtx(t), messageViewersKey(slug, "999")).Result(); n != 0 {
		t.Fatalf("a missing post got a viewers key")
	}
}

func TestMessageViewersOnlyForManagers(t *testing.T) {
	slug := "mv-test-gate"
	newMessageViewersFixture(t, slug)
	if code, _ := viewersAs(t, slug, mvWriter, "1"); code != http.StatusForbidden {
		t.Fatalf("writer: got %d, want 403", code)
	}
	if code, _ := viewersAs(t, slug, mvOther, "1"); code != http.StatusForbidden {
		t.Fatalf("reader: got %d, want 403", code)
	}
}

func TestChannelParticipantsListsJoined(t *testing.T) {
	slug := "mv-test-joined"
	newMessageViewersFixture(t, slug)
	ctx := testCtx(t)
	// One from before join times were kept, one registered now.
	rdb.SAdd(ctx, "channel:"+slug+":registered_emails", mvOther)
	registeringEmail(slug, mvReader)

	r := requestAs(t, Session{ID: mvOwner, Email: mvOwner}, slug, http.MethodGet, "/api/channel/"+slug+"/admin/participants", nil, nil)
	rec := httptest.NewRecorder()
	protectedWithChannelRole(RoleModerator, getChannelParticipants)(rec, r)
	if rec.Code != http.StatusOK {
		t.Fatalf("owner: got %d", rec.Code)
	}
	var list []namedReader
	if err := json.Unmarshal(rec.Body.Bytes(), &list); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if len(list) != 2 || list[0].Email != mvReader || list[0].At == 0 || list[1].Email != mvOther || list[1].At != 0 {
		t.Fatalf("participants: %+v", list)
	}

	r = requestAs(t, Session{ID: mvWriter, Email: mvWriter}, slug, http.MethodGet, "/api/channel/"+slug+"/admin/participants", nil, nil)
	rec = httptest.NewRecorder()
	protectedWithChannelRole(RoleModerator, getChannelParticipants)(rec, r)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("writer: got %d, want 403", rec.Code)
	}
}
