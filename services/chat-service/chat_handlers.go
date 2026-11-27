package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

type chatRecipient struct{ ID, Name string }
type messagePage struct {
	Version        int           `json:"version"`
	RideID         string        `json:"ride_id"`
	Messages       []ChatMessage `json:"messages"`
	Count          int           `json:"count"`
	HasMore        bool          `json:"has_more"`
	ClearedThrough int64         `json:"cleared_through,string"`
}

func chatError(w http.ResponseWriter, status int, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(map[string]string{"message": message})
}
func chatJSON(w http.ResponseWriter, value any) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(value)
}
func chatMember(w http.ResponseWriter, r *http.Request, ride string) (string, bool) {
	user, _, ok := chatMemberRole(w, r, ride)
	return user, ok
}

func chatMemberRole(w http.ResponseWriter, r *http.Request, ride string) (string, string, bool) {
	user := chatIdentity(r)
	if user == "" {
		chatError(w, 401, "Sign in to use ride chat")
		return "", "", false
	}
	if strings.TrimSpace(ride) == "" || len(ride) > 128 {
		chatError(w, 400, "A valid ride is required")
		return "", "", false
	}
	role, err := acceptedRideRole(r, user, ride)
	if err != nil {
		status := membershipStatus(err)
		message := "Ride membership could not be verified. Please retry."
		if status == 403 {
			message = "Join this ride and accept your invitation to use its group chat."
		}
		chatError(w, status, message)
		return "", "", false
	}
	return user, role, true
}
func decodeChatBody(w http.ResponseWriter, r *http.Request, value any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 16384)
	decoder := json.NewDecoder(r.Body)
	if err := decoder.Decode(value); err != nil {
		chatError(w, 400, "Invalid chat request")
		return false
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		chatError(w, 400, "Only one JSON object is allowed")
		return false
	}
	return true
}
func acceptedChatParticipants(r *http.Request, ride string) ([]chatRecipient, error) {
	req, err := http.NewRequestWithContext(r.Context(), "GET", rideServiceURL()+"/api/v1/rides/"+url.PathEscape(ride)+"/participants", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", r.Header.Get("Authorization"))
	response, err := membershipClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	if response.StatusCode != 200 {
		return nil, fmt.Errorf("participants unavailable: %d", response.StatusCode)
	}
	var participants []struct {
		UserID      string `json:"userId"`
		UserIDSnake string `json:"user_id"`
		Name        string `json:"fullName"`
		NameSnake   string `json:"full_name"`
		Status      string `json:"status"`
	}
	if err = json.NewDecoder(io.LimitReader(response.Body, 4<<20)).Decode(&participants); err != nil {
		return nil, err
	}
	recipients := []chatRecipient{}
	seen := map[string]bool{}
	for _, p := range participants {
		id := p.UserID
		if id == "" {
			id = p.UserIDSnake
		}
		name := p.Name
		if name == "" {
			name = p.NameSnake
		}
		if id != "" && strings.EqualFold(p.Status, "ACCEPTED") && !seen[id] {
			recipients = append(recipients, chatRecipient{id, name})
			seen[id] = true
		}
	}
	return recipients, nil
}
func handleMessages(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" && r.Method != "GET" {
		chatError(w, 405, "Method not allowed")
		return
	}
	// Authenticate before decoding potentially untrusted message data.
	if chatIdentity(r) == "" {
		chatError(w, 401, "Sign in to use ride chat")
		return
	}
	if r.Method == "POST" {
		var input struct {
			RideID   string          `json:"ride_id"`
			Content  string          `json:"content"`
			Metadata MessageMetadata `json:"metadata"`
		}
		if !decodeChatBody(w, r, &input) {
			return
		}
		if strings.TrimSpace(input.Content) == "" || len(input.Content) > 2048 {
			chatError(w, 400, "Message must contain 1–2048 bytes")
			return
		}
		user, ok := chatMember(w, r, input.RideID)
		if !ok {
			return
		}
		key := r.Header.Get("Idempotency-Key")
		if len(key) > 128 {
			chatError(w, 400, "Idempotency key too long")
			return
		}
		if key != "" {
			saved, found, err := priorMessage(r.Context(), user, input.RideID, key)
			if err != nil {
				chatError(w, 503, "Chat storage unavailable. Please retry.")
				return
			}
			if found {
				if saved.Content != input.Content || !sameMetadata(saved.Metadata, input.Metadata) {
					chatError(w, 409, errIdempotencyConflict.Error())
					return
				}
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusCreated)
				json.NewEncoder(w).Encode(saved)
				return
			}
		}
		participants, err := acceptedChatParticipants(r, input.RideID)
		if err != nil {
			chatError(w, 503, "Ride participants are unavailable. Please retry.")
			return
		}
		if err := validateMessageMetadata(r, input.RideID, user, &input.Metadata, participants); err != nil {
			chatError(w, 400, err.Error())
			return
		}
		msg := ChatMessage{Metadata: input.Metadata, ID: fmt.Sprintf("%x", randomMessageID()), RideID: input.RideID, SenderID: user, Content: input.Content, Timestamp: time.Now().UTC()}
		recipients := []chatRecipient{}
		for _, p := range participants {
			if p.ID == user {
				msg.SenderName = p.Name
			} else {
				recipients = append(recipients, p)
			}
		}
		var saved ChatMessage
		if chatDB != nil {
			saved, err = persistMessage(r.Context(), chatDB, msg, key, recipients)
		} else {
			saved, err = store.saveMessage(msg, key, recipients)
		}
		if errors.Is(err, errIdempotencyConflict) {
			chatError(w, 409, err.Error())
			return
		}
		if err != nil {
			chatError(w, 503, "Chat storage unavailable. Please retry.")
			return
		}
		chatEvents.publish(input.RideID)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(201)
		json.NewEncoder(w).Encode(saved)
		return
	}
	ride := r.URL.Query().Get("ride_id")
	user, ok := chatMember(w, r, ride)
	if !ok {
		return
	}
	if r.URL.Query().Has("summary") {
		writeChatSummary(w, r, ride, user)
		return
	}
	if r.URL.Query().Get("scope") == "unread_snapshot" {
		writeUnreadSnapshot(w, r, ride, user)
		return
	}
	beforeSequence := int64(0)
	if raw := r.URL.Query().Get("before_sequence"); raw != "" {
		value, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || value <= 0 {
			chatError(w, 400, "Invalid message cursor")
			return
		}
		beforeSequence = value
	}
	var before *time.Time
	if raw := r.URL.Query().Get("before"); raw != "" {
		value, err := time.Parse(time.RFC3339Nano, raw)
		if err != nil {
			chatError(w, 400, "Invalid before timestamp")
			return
		}
		before = &value
	}
	filter := chatFilter{Query: strings.TrimSpace(r.URL.Query().Get("q")), Pinned: r.URL.Query().Get("pinned") == "true"}
	if len(filter.Query) > 200 {
		chatError(w, 400, "Search must be at most 200 bytes")
		return
	}
	var page messagePage
	var err error
	if chatDB != nil {
		page, err = loadMessagePage(r.Context(), chatDB, ride, user, beforeSequence, before, filter)
	} else {
		page = store.messagePage(ride, user, beforeSequence, before, filter)
	}
	if err != nil {
		chatError(w, 503, "Chat storage unavailable. Please retry.")
		return
	}
	chatJSON(w, page)
}
func handleReceipts(w http.ResponseWriter, r *http.Request) {
	if r.Method == "GET" {
		handleReceiptStatus(w, r)
		return
	}
	if r.Method != "POST" {
		chatError(w, 405, "Method not allowed")
		return
	}
	var input struct {
		RideID string   `json:"ride_id"`
		IDs    []string `json:"message_ids"`
		State  string   `json:"state"`
	}
	if !decodeChatBody(w, r, &input) {
		return
	}
	user, ok := chatMember(w, r, input.RideID)
	if !ok {
		return
	}
	if len(input.IDs) == 0 || len(input.IDs) > 100 || (input.State != "delivered" && input.State != "read") {
		chatError(w, 400, "Supply up to 100 message IDs and a delivered or read state")
		return
	}
	for _, id := range input.IDs {
		if len(id) == 0 || len(id) > 128 {
			chatError(w, 400, "Invalid message ID")
			return
		}
	}
	var changed int64
	var err error
	if chatDB != nil {
		changed, err = recordReceipts(r.Context(), chatDB, input.RideID, user, input.IDs, input.State)
	} else {
		changed = store.recordReceipts(input.RideID, user, input.IDs, input.State)
	}
	if err != nil {
		chatError(w, 503, "Receipt storage unavailable. Please retry.")
		return
	}
	if changed > 0 {
		chatEvents.publish(input.RideID)
	}
	chatJSON(w, map[string]any{"updated": changed})
}
func handleClearChat(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" {
		chatError(w, 405, "Method not allowed")
		return
	}
	var input struct {
		RideID  string  `json:"ride_id"`
		Through *string `json:"through_sequence"`
	}
	if !decodeChatBody(w, r, &input) {
		return
	}
	user, ok := chatMember(w, r, input.RideID)
	if !ok {
		return
	}
	var through int64
	var err error
	ceiling := []int64{}
	if input.Through != nil {
		value, parseErr := strconv.ParseInt(*input.Through, 10, 64)
		if parseErr != nil || value < 0 {
			chatError(w, 400, "Invalid clear-chat boundary")
			return
		}
		ceiling = append(ceiling, value)
	}
	if chatDB != nil {
		through, err = clearChat(r.Context(), chatDB, input.RideID, user, ceiling...)
	} else {
		through = store.clearChat(input.RideID, user, ceiling...)
	}
	if err != nil {
		chatError(w, 503, "Unable to clear chat. Please retry.")
		return
	}
	chatEvents.publish(input.RideID)
	chatJSON(w, map[string]any{"cleared_through": strconv.FormatInt(through, 10)})
}
func handleInbox(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" {
		chatError(w, 405, "Method not allowed")
		return
	}
	user := chatIdentity(r)
	if user == "" {
		chatError(w, 401, "Sign in to use ride chat")
		return
	}
	page := 0
	if raw := r.URL.Query().Get("page"); raw != "" {
		value, err := strconv.Atoi(raw)
		if err != nil || value < 0 || value > 100000 {
			chatError(w, 400, "Invalid inbox page")
			return
		}
		page = value
	}
	rooms, err := memberRooms(r)
	if err != nil {
		chatError(w, 503, "Ride inbox unavailable. Please retry.")
		return
	}
	ids := []string{}
	for _, room := range rooms {
		ids = append(ids, room.RideID)
	}
	var messages []ChatMessage
	if chatDB != nil {
		messages, err = loadUndelivered(r.Context(), chatDB, user, ids)
	} else {
		messages = store.undelivered(user, ids)
	}
	if err != nil {
		chatError(w, 503, "Chat storage unavailable. Please retry.")
		return
	}
	next := page
	if len(messages) < 100 {
		if len(rooms) == 50 {
			next++
		} else {
			next = 0
		}
	}
	chatJSON(w, map[string]any{"messages": messages, "next_page": next})
}

type receiptStatus struct {
	ID         string `json:"id"`
	Recipients int    `json:"recipient_count"`
	Delivered  int    `json:"delivered_count"`
	Read       int    `json:"read_count"`
}

func handleReceiptStatus(w http.ResponseWriter, r *http.Request) {
	ride := r.URL.Query().Get("ride_id")
	user, ok := chatMember(w, r, ride)
	if !ok {
		return
	}
	ids := r.URL.Query()["message_id"]
	if len(ids) == 0 || len(ids) > 100 {
		chatError(w, 400, "Supply up to 100 message IDs")
		return
	}
	for _, id := range ids {
		if len(id) == 0 || len(id) > 128 {
			chatError(w, 400, "Invalid message ID")
			return
		}
	}
	var result []receiptStatus
	var err error
	if chatDB != nil {
		result, err = loadReceiptStatus(r.Context(), chatDB, ride, user, ids)
	} else {
		result = store.receiptStatus(ride, user, ids)
	}
	if err != nil {
		chatError(w, 503, "Receipt storage unavailable. Please retry.")
		return
	}
	chatJSON(w, result)
}
