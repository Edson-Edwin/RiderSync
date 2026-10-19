package main

import (
	"context"
	"fmt"
	"testing"
	"time"
)

func TestChatMetadataReactionsPinsAndSearchPersist(t *testing.T) {
	pool, err := openChatDB(context.Background(), chatTestDatabase(t))
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	ctx := context.Background()
	ride := fmt.Sprintf("features-%d", time.Now().UnixNano())
	defer pool.Exec(ctx, "DELETE FROM chat_schema.messages WHERE ride_id=$1", ride)
	metadata := MessageMetadata{Mentions: []string{"two"}, Meeting: &MeetingPoint{Latitude: 9, Longitude: 76, Name: "Riders cafe"}}
	msg, err := persistMessage(ctx, pool, ChatMessage{ID: ride + "-one", RideID: ride, SenderID: "one", Content: "Meet at the cafe", Metadata: metadata}, "key", []chatRecipient{{ID: "two"}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = pool.Exec(ctx, "INSERT INTO chat_schema.reactions(message_id,user_id,emoji) VALUES($1,'two','👍')", msg.ID); err != nil {
		t.Fatal(err)
	}
	if _, err = pool.Exec(ctx, "UPDATE chat_schema.messages SET pinned=true WHERE id=$1", msg.ID); err != nil {
		t.Fatal(err)
	}
	page, err := loadMessagePage(ctx, pool, ride, "two", 0, nil, chatFilter{Query: "CAFE", Pinned: true})
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Messages) != 1 || page.Messages[0].Metadata.Meeting.Name != "Riders cafe" || !page.Messages[0].Pinned || len(page.Messages[0].Reactions["👍"]) != 1 {
		t.Fatalf("lost metadata: %+v", page)
	}
	empty, err := loadMessagePage(ctx, pool, ride, "two", 0, nil, chatFilter{Query: "missing"})
	if err != nil || len(empty.Messages) != 0 {
		t.Fatalf("search: %v %+v", err, empty)
	}
	_, err = clearChat(ctx, pool, ride, "two", msg.Sequence)
	if err != nil {
		t.Fatal(err)
	}
	page, err = loadMessagePage(ctx, pool, ride, "two", 0, nil, chatFilter{Query: "cafe", Pinned: true})
	if err != nil || len(page.Messages) != 0 {
		t.Fatalf("clear leaked pinned search: %v %+v", err, page)
	}
	other, err := loadMessagePage(ctx, pool, ride, "one", 0, nil)
	if err != nil || len(other.Messages) != 1 {
		t.Fatal("clear removed another rider's history")
	}
}
