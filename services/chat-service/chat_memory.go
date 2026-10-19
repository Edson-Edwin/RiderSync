package main

import (
	"errors"
	"sort"
	"strings"
	"time"
)

type memoryReceipt struct{ delivered, read bool }

func (s *ChatStore) initLocked() {
	if s.receipts == nil {
		s.receipts = map[string]map[string]*memoryReceipt{}
	}
	if s.cleared == nil {
		s.cleared = map[string]map[string]int64{}
	}
	if s.idempotency == nil {
		s.idempotency = map[string]ChatMessage{}
	}
}
func (s *ChatStore) withReceiptsLocked(m ChatMessage, user string) ChatMessage {
	m.RecipientCount = 0
	m.DeliveredCount = 0
	m.ReadCount = 0
	m.DeliveredToMe = false
	m.ReadByMe = false
	if user != m.SenderID {
		m.ClientID = ""
	}
	for id, receipt := range s.receipts[m.ID] {
		m.RecipientCount++
		if receipt.delivered {
			m.DeliveredCount++
		}
		if receipt.read {
			m.ReadCount++
		}
		if id == user {
			m.DeliveredToMe = receipt.delivered
			m.ReadByMe = receipt.read
		}
	}
	return m
}
func (s *ChatStore) saveMessage(m ChatMessage, key string, recipients []chatRecipient) (ChatMessage, error) {
	s.Lock()
	defer s.Unlock()
	s.initLocked()
	s.pruneLocked(time.Now())
	retryKey := m.SenderID + "\x00" + m.RideID + "\x00" + key
	if key != "" {
		if saved, ok := s.idempotency[retryKey]; ok {
			if saved.Content != m.Content || !sameMetadata(saved.Metadata, m.Metadata) {
				return ChatMessage{}, errIdempotencyConflict
			}
			return s.withReceiptsLocked(saved, m.SenderID), nil
		}
	}
	if _, exists := s.touched[m.RideID]; !exists && len(s.touched) >= maxChatRooms {
		return ChatMessage{}, errors.New("chat capacity reached")
	}
	s.sequence++
	m.ClientID = key
	m.Sequence = s.sequence
	m.Timestamp = time.Now().UTC()
	s.receipts[m.ID] = map[string]*memoryReceipt{}
	for _, recipient := range recipients {
		if recipient.ID != m.SenderID {
			s.receipts[m.ID][recipient.ID] = &memoryReceipt{}
		}
	}
	messages := s.messages[m.RideID]
	if len(messages) >= maxChatMessages {
		old := messages[0]
		delete(s.receipts, old.ID)
		for k, saved := range s.idempotency {
			if saved.ID == old.ID {
				delete(s.idempotency, k)
			}
		}
		messages = messages[1:]
	}
	s.messages[m.RideID] = append(messages, m)
	s.touched[m.RideID] = m.Timestamp
	if key != "" {
		s.idempotency[retryKey] = m
	}
	return s.withReceiptsLocked(m, m.SenderID), nil
}
func (s *ChatStore) messagePage(ride, user string, before int64, beforeTime *time.Time, filters ...chatFilter) messagePage {
	s.Lock()
	defer s.Unlock()
	s.initLocked()
	s.pruneLocked(time.Now())
	cutoff := s.cleared[ride][user]
	filter := chatFilter{}
	if len(filters) > 0 {
		filter = filters[0]
	}
	messages := []ChatMessage{}
	for _, m := range s.messages[ride] {
		if m.Sequence <= cutoff || (before > 0 && m.Sequence >= before) || (beforeTime != nil && !m.Timestamp.Before(*beforeTime)) {
			continue
		}
		if (filter.Pinned && !m.Pinned) || (filter.Query != "" && !strings.Contains(strings.ToLower(m.Content), strings.ToLower(filter.Query))) {
			continue
		}
		messages = append(messages, s.withReceiptsLocked(m, user))
	}
	more := len(messages) > 50
	if more {
		messages = messages[len(messages)-50:]
	}
	return messagePage{Version: 2, RideID: ride, Messages: messages, Count: len(messages), HasMore: more, ClearedThrough: cutoff}
}
func (s *ChatStore) recordReceipts(ride, user string, ids []string, state string) int64 {
	s.Lock()
	defer s.Unlock()
	s.initLocked()
	wanted := map[string]bool{}
	for _, id := range ids {
		wanted[id] = true
	}
	var changed int64
	for _, m := range s.messages[ride] {
		if !wanted[m.ID] {
			continue
		}
		receipt := s.receipts[m.ID][user]
		if receipt == nil {
			continue
		}
		if state == "read" && !receipt.read {
			receipt.read = true
			receipt.delivered = true
			changed++
		} else if state == "delivered" && !receipt.delivered {
			receipt.delivered = true
			changed++
		}
	}
	return changed
}
func (s *ChatStore) clearChat(ride, user string, ceiling ...int64) int64 {
	s.Lock()
	defer s.Unlock()
	s.initLocked()
	if s.cleared[ride] == nil {
		s.cleared[ride] = map[string]int64{}
	}
	var through int64
	for _, m := range s.messages[ride] {
		if m.Sequence > through {
			through = m.Sequence
		}
	}
	if len(ceiling) > 0 && ceiling[0] < through {
		through = ceiling[0]
	}
	if through > s.cleared[ride][user] {
		s.cleared[ride][user] = through
	}
	return s.cleared[ride][user]
}
func (s *ChatStore) undelivered(user string, rides []string) []ChatMessage {
	s.Lock()
	defer s.Unlock()
	s.initLocked()
	s.pruneLocked(time.Now())
	result := []ChatMessage{}
	for _, ride := range rides {
		for _, m := range s.messages[ride] {
			receipt := s.receipts[m.ID][user]
			if receipt != nil && !receipt.delivered && m.Sequence > s.cleared[ride][user] {
				result = append(result, s.withReceiptsLocked(m, user))
			}
		}
	}
	sort.Slice(result, func(i, j int) bool { return result[i].Sequence < result[j].Sequence })
	if len(result) > 100 {
		result = result[:100]
	}
	return result
}

func (s *ChatStore) receiptStatus(ride, user string, ids []string) []receiptStatus {
	s.Lock()
	defer s.Unlock()
	wanted := map[string]bool{}
	for _, id := range ids {
		wanted[id] = true
	}
	result := []receiptStatus{}
	for _, msg := range s.messages[ride] {
		if wanted[msg.ID] && msg.SenderID == user {
			m := s.withReceiptsLocked(msg, user)
			result = append(result, receiptStatus{m.ID, m.RecipientCount, m.DeliveredCount, m.ReadCount})
		}
	}
	return result
}
