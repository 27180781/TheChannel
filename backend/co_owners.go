package main

import (
	"context"
	"encoding/json"
	"net/http"
	"sort"
	"strings"
	"time"
)

// Extra owners, the co_owners paid add-on (Magnet's SPEC §66, נסים
// 14.12.2026). A channel has one owner, set when it was opened (ownerEmail).
// With the add-on in force that owner — and only that owner — may make up to
// maxCoOwners more people owners in the team screen, and remove them again.
//
// The people made owners this way are listed in the channel hash
// (addonCoOwners, comma separated). The list is what tells them apart from
// owners a super admin set by hand, who are never touched here. When the
// add-on runs out, everyone on the list acts as a manager (moderator): every
// owner-only route refuses them and the user-info the page reads says
// moderator, until the add-on is paid again. Their stored role stays owner,
// so a renewal gives it back without anyone re-adding them.
const (
	addonHashCoOwners    = "addonCoOwnersUntil"
	addonHashCoOwnerList = "addonCoOwners"
	maxCoOwners          = 3
)

// channelCoOwnersActive is the co_owners add-on in force on ch.
func channelCoOwnersActive(ch *ChannelData) bool {
	return ch != nil && addonActive(ch.CoOwnersUntil)
}

func parseCoOwnerList(v string) []string {
	out := []string{}
	seen := map[string]bool{}
	for _, e := range strings.Split(v, ",") {
		e = normEmail(e)
		if e != "" && !seen[e] {
			seen[e] = true
			out = append(out, e)
		}
	}
	sort.Strings(out)
	return out
}

func isCoOwner(ch *ChannelData, email string) bool {
	if ch == nil || email == "" {
		return false
	}
	for _, e := range ch.CoOwners {
		if e == email {
			return true
		}
	}
	return false
}

// coOwnerLapsed: email holds owner on ch only through the add-on, and the
// add-on is not in force now. Such a person acts as a moderator.
func coOwnerLapsed(ch *ChannelData, email string) bool {
	return isCoOwner(ch, email) && !channelCoOwnersActive(ch)
}

// isChannelCreator: email is the channel's own owner, the one who may manage
// extra owners.
func isChannelCreator(ch *ChannelData, email string) bool {
	return ch != nil && email != "" && normEmail(ch.OwnerEmail) == email
}

// storeCoOwnerList writes the list, only while the channel hash exists.
func storeCoOwnerList(ctx context.Context, slug string, list []string) error {
	return rdb.Eval(ctx, `if redis.call('EXISTS', KEYS[1]) == 1 then
  if ARGV[1] == '' then return redis.call('HDEL', KEYS[1], 'addonCoOwners') end
  return redis.call('HSET', KEYS[1], 'addonCoOwners', ARGV[1]) end return 0`,
		[]string{"channel:" + slug}, strings.Join(list, ",")).Err()
}

// coOwnerPlan checks the owner-role part of an owner's team edit before it is
// applied: who may be made owner, and whose owner role may be changed. It
// answers the HTTP error itself and returns ok=false when the edit is refused.
//
// granted are the emails this edit makes owners; touchable are the co-owners
// whose role this edit may change (the creator may always demote or remove a
// co-owner, add-on or not, so a lapsed one can be cleaned up).
func coOwnerPlan(w http.ResponseWriter, r *http.Request, ch *ChannelData, changes []channelUserChange) (granted map[string]bool, touchable map[string]bool, ok bool) {
	s, _ := sessionEmail(r)
	holdsOwner := func(e string) bool {
		v, ok := privilegesUsers.Load(e)
		u, isUser := v.(User)
		return ok && isUser && u.ChannelRoles[ch.Slug] == RoleOwner
	}
	caller := normEmail(s.Email)
	if isSuperAdmin(r) {
		caller = normEmail(ch.OwnerEmail) // an operator acts for the creator
	}
	return coOwnerPlanFor(w, caller, ch, changes, holdsOwner)
}

// coOwnerPlanFor is coOwnerPlan for a known caller.
//
// holdsOwner says who holds owner already: the team screen sends its whole
// list back, owners included, and re-sending an owner row grants nothing.
func coOwnerPlanFor(w http.ResponseWriter, caller string, ch *ChannelData, changes []channelUserChange, holdsOwner func(string) bool) (granted map[string]bool, touchable map[string]bool, ok bool) {
	granted = map[string]bool{}
	touchable = map[string]bool{}
	creator := isChannelCreator(ch, caller)

	keep := map[string]bool{}
	for _, e := range ch.CoOwners {
		keep[e] = true
	}
	for _, c := range changes {
		e := normEmail(c.Email)
		if e == "" {
			continue
		}
		if c.Role == RoleOwner {
			if isCoOwner(ch, e) {
				continue // already one: nothing to grant
			}
			if isChannelCreator(ch, e) || holdsOwner(e) {
				continue
			}
			if !creator {
				writeJSONError(w, http.StatusForbidden, "not_creator", "רק מי שפתח את הערוץ יכול להוסיף בעלים")
				return nil, nil, false
			}
			if !channelCoOwnersActive(ch) {
				writeJSONError(w, http.StatusPaymentRequired, "addon_required", "הוספת בעלים נוספים זמינה עם השדרוג \"בעלים נוספים\" בלשונית השדרוגים")
				return nil, nil, false
			}
			granted[e] = true
			keep[e] = true
			continue
		}
		if isCoOwner(ch, e) {
			if !creator {
				continue // left untouched, as any owner's row is for a non-creator
			}
			touchable[e] = true
			delete(keep, e)
		}
	}
	if len(keep) > maxCoOwners {
		writeJSONError(w, http.StatusBadRequest, "too_many_owners", "אפשר להוסיף עד 3 בעלים נוספים")
		return nil, nil, false
	}
	return granted, touchable, true
}

// nextCoOwnerList is the list after a committed edit: the co-owners and new
// grants that still hold owner.
func nextCoOwnerList(slug string, ch *ChannelData, granted map[string]bool, users []User) []string {
	was := map[string]bool{}
	for _, e := range ch.CoOwners {
		was[e] = true
	}
	out := []string{}
	for _, u := range users {
		e := normEmail(u.Email)
		if u.ChannelRoles[slug] == RoleOwner && (was[e] || granted[e]) && !isChannelCreator(ch, e) {
			out = append(out, e)
		}
	}
	sort.Strings(out)
	return out
}

// getChannelCoOwners – owner: what the team screen needs to offer extra
// owners: whether the add-on is in force, whether the caller is the creator
// (the only one who may add them), and who is on the list.
func getChannelCoOwners(w http.ResponseWriter, r *http.Request) {
	ch := channelFromCtx(r)
	s, _ := sessionEmail(r)
	var until *string
	if ch != nil && !ch.CoOwnersUntil.IsZero() {
		v := ch.CoOwnersUntil.UTC().Format(time.RFC3339)
		until = &v
	}
	list := []string{}
	if ch != nil {
		list = ch.CoOwners
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{
		"active":    channelCoOwnersActive(ch),
		"until":     until,
		"isCreator": isChannelCreator(ch, normEmail(s.Email)) || isSuperAdmin(r),
		"coOwners":  list,
		"max":       maxCoOwners,
	})
}
