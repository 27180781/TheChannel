package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi"
	"github.com/redis/go-redis/v9"
)

// Who saw a post, and who joined the channel, for the channel's managers
// (moderator and up). Only signed-in readers can be named: a guest has no
// address, so guests are counted by the views counter and listed nowhere.
//
// A post's viewers are a sorted set beside its reactions and reporters,
// channel:{slug}:message:{id}:viewers, member the reader's normalised email,
// score the unix time of the first view (ZADD NX, so a re-read never moves
// it). Staff (writer and up) are never recorded: they are the authors, and a
// list full of the channel's own team answers nothing.
//
// The join time sits in channel:{slug}:joined beside registered_emails, the
// set that has always backed the participants count. Addresses registered
// before this file existed have no time and are listed without one.

func messageViewersKey(slug string, id string) string {
	return fmt.Sprintf("channel:%s:message:%s:viewers", slug, id)
}

func joinedKey(slug string) string {
	return fmt.Sprintf("channel:%s:joined", slug)
}

// maxSeenPerRequest bounds one /messages/seen call; the live stream delivers
// one post at a time, so a handful is already generous.
const maxSeenPerRequest = 20

// readerEmail is the signed-in reader's normalised address when they are to
// be recorded as a viewer: signed in, below writer on this channel, and not
// a crawler. "" means nothing is recorded.
func readerEmail(r *http.Request, slug string) string {
	s, ok := sessionEmail(r)
	if !ok {
		return ""
	}
	email := normEmail(s.Email)
	if email == "" || isCrawler(r) || hasChannelRole(r, slug, RoleWriter) {
		return ""
	}
	return email
}

// recordMessageViewers marks email as having seen every post in ids. Best
// effort, off the request's own deadline: a failed write costs a name on a
// list, never a page.
func recordMessageViewers(slug, email string, ids []string) {
	if email == "" || len(ids) == 0 {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	now := float64(time.Now().Unix())
	pipe := rdb.Pipeline()
	for _, id := range ids {
		pipe.ZAddNX(ctx, messageViewersKey(slug, id), redis.Z{Score: now, Member: email})
	}
	if _, err := pipe.Exec(ctx); err != nil {
		log.Printf("recordMessageViewers: %s: %d posts: %v\n", slug, len(ids), err)
	}
}

// recordJoined stamps the first time email entered slug. Called beside the
// registered_emails write, which stays the source of the count.
func recordJoined(ctx context.Context, slug, email string) {
	email = normEmail(email)
	if slug == "" || email == "" {
		return
	}
	rdb.ZAddNX(ctx, joinedKey(slug), redis.Z{Score: float64(time.Now().Unix()), Member: email})
}

// POST /api/channel/{slug}/messages/seen {"ids":[1,2]}
// The live stream pushes new posts without a /messages read, so a reader who
// was online when a post went out tells the server they got it. Ids the
// channel does not have are dropped, so the call cannot create keys at will.
func markMessagesSeen(w http.ResponseWriter, r *http.Request) {
	slug := channelSlugFromCtx(r)
	email := readerEmail(r, slug)
	var body struct {
		IDs []int64 `json:"ids"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&body); err != nil {
		http.Error(w, "invalid body", http.StatusBadRequest)
		return
	}
	if email == "" || len(body.IDs) == 0 {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if len(body.IDs) > maxSeenPerRequest {
		body.IDs = body.IDs[:maxSeenPerRequest]
	}
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	pipe := rdb.Pipeline()
	exists := make([]*redis.IntCmd, len(body.IDs))
	for i, id := range body.IDs {
		exists[i] = pipe.Exists(ctx, fmt.Sprintf("channel:%s:messages:%d", slug, id))
	}
	if _, err := pipe.Exec(ctx); err != nil {
		http.Error(w, "error", http.StatusInternalServerError)
		return
	}
	ids := make([]string, 0, len(body.IDs))
	for i, id := range body.IDs {
		if exists[i].Val() == 1 {
			ids = append(ids, strconv.FormatInt(id, 10))
		}
	}
	go recordMessageViewers(slug, email, ids)
	w.WriteHeader(http.StatusNoContent)
}

type namedReader struct {
	Email string `json:"email"`
	Name  string `json:"name"`
	// Unix seconds; 0 when the time was not kept (joined before it was).
	At int64 `json:"at"`
}

// readerNames looks the display names up in the sign-in records, one HMGET.
func readerNames(ctx context.Context, emails []string) map[string]string {
	out := make(map[string]string, len(emails))
	if len(emails) == 0 {
		return out
	}
	vals, err := rdb.HMGet(ctx, signInsKey, emails...).Result()
	if err != nil {
		return out
	}
	for i, v := range vals {
		raw, ok := v.(string)
		if !ok {
			continue
		}
		var rec signInRecord
		if json.Unmarshal([]byte(raw), &rec) == nil {
			out[emails[i]] = rec.Name
		}
	}
	return out
}

// GET /api/channel/{slug}/admin/messages/{id}/viewers
func getMessageViewers(w http.ResponseWriter, r *http.Request) {
	slug := channelSlugFromCtx(r)
	id := chi.URLParam(r, "id")
	if _, err := strconv.ParseInt(id, 10, 64); err != nil {
		http.Error(w, "invalid id", http.StatusBadRequest)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	zs, err := rdb.ZRangeWithScores(ctx, messageViewersKey(slug, id), 0, -1).Result()
	if err != nil {
		http.Error(w, "error", http.StatusInternalServerError)
		return
	}
	views, _ := strconv.ParseInt(rdb.HGet(ctx, fmt.Sprintf("channel:%s:messages:%s", slug, id), "views").Val(), 10, 64)

	emails := make([]string, len(zs))
	for i, z := range zs {
		emails[i], _ = z.Member.(string)
	}
	names := readerNames(ctx, emails)
	list := make([]namedReader, 0, len(zs))
	for i, z := range zs {
		list = append(list, namedReader{Email: emails[i], Name: names[emails[i]], At: int64(z.Score)})
	}
	// Most recent first.
	sort.SliceStable(list, func(i, j int) bool { return list[i].At > list[j].At })

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{"viewers": list, "views": views})
}

// GET /api/channel/{slug}/admin/participants
func getChannelParticipants(w http.ResponseWriter, r *http.Request) {
	slug := channelSlugFromCtx(r)
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	pipe := rdb.Pipeline()
	membersCmd := pipe.SMembers(ctx, fmt.Sprintf("channel:%s:registered_emails", slug))
	joinedCmd := pipe.ZRangeWithScores(ctx, joinedKey(slug), 0, -1)
	if _, err := pipe.Exec(ctx); err != nil && err != redis.Nil {
		http.Error(w, "error", http.StatusInternalServerError)
		return
	}
	at := make(map[string]int64, len(joinedCmd.Val()))
	for _, z := range joinedCmd.Val() {
		if e, ok := z.Member.(string); ok {
			at[e] = int64(z.Score)
		}
	}
	seen := map[string]bool{}
	emails := make([]string, 0, len(membersCmd.Val()))
	for _, e := range membersCmd.Val() {
		e = normEmail(e)
		if e == "" || seen[e] {
			continue
		}
		seen[e] = true
		emails = append(emails, e)
	}
	names := readerNames(ctx, emails)
	list := make([]namedReader, 0, len(emails))
	for _, e := range emails {
		list = append(list, namedReader{Email: e, Name: names[e], At: at[e]})
	}
	// Newest first; those without a time follow, by address.
	sort.Slice(list, func(i, j int) bool {
		if list[i].At != list[j].At {
			return list[i].At > list[j].At
		}
		return strings.Compare(list[i].Email, list[j].Email) < 0
	})

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(list)
}
