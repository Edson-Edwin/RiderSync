package main

import (
	"encoding/json"
	"errors"
	"io"
	"math"
	"net/http"
	"net/url"
	"strings"
)

type chatFilter struct {
	Query  string
	Pinned bool
}
type MeetingPoint struct {
	Latitude  float64 `json:"latitude"`
	Longitude float64 `json:"longitude"`
	Name      string  `json:"name"`
}
type ReplyPreview struct {
	ID      string `json:"id"`
	Sender  string `json:"sender"`
	Content string `json:"content"`
}
type MessageMetadata struct {
	ReplyTo  string        `json:"reply_to,omitempty"`
	Reply    *ReplyPreview `json:"reply,omitempty"`
	Mentions []string      `json:"mentions,omitempty"`
	Meeting  *MeetingPoint `json:"meeting,omitempty"`
}

func validateMessageMetadata(r *http.Request, ride, user string, m *MessageMetadata, participants []chatRecipient) error {
	m.Reply = nil
	if len(m.ReplyTo) > 128 || len(m.Mentions) > 30 {
		return errors.New("Invalid reply or mention list")
	}
	members := map[string]bool{}
	for _, p := range participants {
		members[p.ID] = true
	}
	seen := map[string]bool{}
	for _, id := range m.Mentions {
		if !members[id] || seen[id] {
			return errors.New("Mention an accepted rider once")
		}
		seen[id] = true
	}
	if p := m.Meeting; p != nil {
		if len(p.Name) > 200 || strings.TrimSpace(p.Name) == "" || math.IsNaN(p.Latitude) || math.IsNaN(p.Longitude) || math.Abs(p.Latitude) > 90 || math.Abs(p.Longitude) > 180 {
			return errors.New("Invalid meeting point")
		}
	}
	if m.ReplyTo != "" {
		var original ChatMessage
		found := false
		if chatDB != nil {
			err := chatDB.QueryRow(r.Context(), `SELECT id,sender_name,content FROM chat_schema.messages WHERE ride_id=$1 AND id=$2 AND sequence>COALESCE((SELECT through_sequence FROM chat_schema.cleared_chats WHERE ride_id=$1 AND user_id=$3),0)`, ride, m.ReplyTo, user).Scan(&original.ID, &original.SenderName, &original.Content)
			found = err == nil
		} else {
			store.RLock()
			for _, v := range store.messages[ride] {
				if v.ID == m.ReplyTo && v.Sequence > store.cleared[ride][user] {
					original = v
					found = true
					break
				}
			}
			store.RUnlock()
		}
		if !found {
			return errors.New("Reply target is unavailable in this chat")
		}
		text := []rune(original.Content)
		if len(text) > 180 {
			text = text[:180]
		}
		m.Reply = &ReplyPreview{ID: original.ID, Sender: original.SenderName, Content: string(text)}
	}
	return nil
}
func chatLeader(r *http.Request, ride, user string) bool {
	// The membership endpoint derives the role from persisted ride membership.
	req, err := http.NewRequestWithContext(r.Context(), "GET", rideServiceURL()+"/api/v1/rides/"+url.PathEscape(ride)+"/membership", nil)
	if err != nil {
		return false
	}
	req.Header.Set("Authorization", r.Header.Get("Authorization"))
	res, err := membershipClient.Do(req)
	if err != nil {
		return false
	}
	defer res.Body.Close()
	var m struct {
		Member bool   `json:"member"`
		Role   string `json:"role"`
		Status string `json:"status"`
	}
	return res.StatusCode == 200 && json.NewDecoder(io.LimitReader(res.Body, 65536)).Decode(&m) == nil && m.Member && strings.EqualFold(m.Role, "LEADER") && strings.EqualFold(m.Status, "ACCEPTED")
}
func handleChatAction(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" {
		chatError(w, 405, "Method not allowed")
		return
	}
	var in struct {
		RideID    string `json:"ride_id"`
		MessageID string `json:"message_id"`
		Action    string `json:"action"`
		Emoji     string `json:"emoji"`
		Enabled   bool   `json:"enabled"`
	}
	if !decodeChatBody(w, r, &in) {
		return
	}
	user, ok := chatMember(w, r, in.RideID)
	if !ok {
		return
	}
	if len(in.MessageID) > 128 || in.MessageID == "" {
		chatError(w, 400, "Choose a message")
		return
	}
	if in.Action != "pin" && in.Action != "reaction" {
		chatError(w, 400, "Invalid chat action")
		return
	}
	allowed := map[string]bool{"👍": true, "❤️": true, "😂": true, "😮": true, "🙏": true, "✅": true}
	if in.Action == "reaction" && in.Enabled && !allowed[in.Emoji] {
		chatError(w, 400, "Choose a supported reaction")
		return
	}
	if in.Action == "pin" && !chatLeader(r, in.RideID, user) {
		chatError(w, 403, "Only the ride leader can pin messages")
		return
	}
	if chatDB != nil {
		tx, err := chatDB.Begin(r.Context())
		if err != nil {
			chatError(w, 503, "Chat unavailable")
			return
		}
		defer tx.Rollback(r.Context())
		if err = lockChatRoom(r.Context(), tx, in.RideID); err != nil {
			chatError(w, 503, "Chat unavailable")
			return
		}
		var found bool
		err = tx.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM chat_schema.messages WHERE id=$1 AND ride_id=$2 AND sequence>COALESCE((SELECT through_sequence FROM chat_schema.cleared_chats WHERE ride_id=$2 AND user_id=$3),0))`, in.MessageID, in.RideID, user).Scan(&found)
		if err != nil {
			chatError(w, 503, "Chat unavailable")
			return
		}
		if !found {
			chatError(w, 404, "Message unavailable")
			return
		}
		if in.Action == "pin" {
			if in.Enabled {
				var count int
				err = tx.QueryRow(r.Context(), `SELECT count(*) FROM chat_schema.messages WHERE ride_id=$1 AND pinned AND id<>$2`, in.RideID, in.MessageID).Scan(&count)
				if err != nil {
					chatError(w, 503, "Chat unavailable")
					return
				}
				if count >= 5 {
					chatError(w, 409, "Unpin a message before adding another (maximum five)")
					return
				}
			}
			_, err = tx.Exec(r.Context(), `UPDATE chat_schema.messages SET pinned=$1 WHERE id=$2`, in.Enabled, in.MessageID)
		} else if in.Enabled {
			_, err = tx.Exec(r.Context(), `INSERT INTO chat_schema.reactions(message_id,user_id,emoji) VALUES($1,$2,$3) ON CONFLICT(message_id,user_id) DO UPDATE SET emoji=excluded.emoji`, in.MessageID, user, in.Emoji)
		} else {
			_, err = tx.Exec(r.Context(), `DELETE FROM chat_schema.reactions WHERE message_id=$1 AND user_id=$2`, in.MessageID, user)
		}
		if err == nil {
			err = notifyChat(r.Context(), tx, in.RideID)
		}
		if err == nil {
			err = tx.Commit(r.Context())
		}
		if err != nil {
			chatError(w, 503, "Unable to save chat action")
			return
		}
	} else {
		store.Lock()
		store.initLocked()
		found := false
		pinCount := 0
		for _, m := range store.messages[in.RideID] {
			if m.Pinned && m.ID != in.MessageID {
				pinCount++
			}
		}
		for i, m := range store.messages[in.RideID] {
			if m.ID != in.MessageID || m.Sequence <= store.cleared[in.RideID][user] {
				continue
			}
			found = true
			if in.Action == "pin" {
				if in.Enabled && pinCount >= 5 {
					store.Unlock()
					chatError(w, 409, "Maximum five pinned messages")
					return
				}
				m.Pinned = in.Enabled
			} else {
				reactions := map[string][]string{}
				for emoji, ids := range m.Reactions {
					for _, id := range ids {
						if id != user {
							reactions[emoji] = append(reactions[emoji], id)
						}
					}
				}
				if in.Enabled {
					reactions[in.Emoji] = append(reactions[in.Emoji], user)
				}
				m.Reactions = reactions
			}
			store.messages[in.RideID][i] = m
		}
		store.Unlock()
		if !found {
			chatError(w, 404, "Message unavailable")
			return
		}
	}
	chatEvents.publish(in.RideID)
	chatJSON(w, map[string]bool{"saved": true})
}
