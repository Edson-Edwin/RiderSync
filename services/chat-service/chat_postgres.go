package main

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"time"
)

var errIdempotencyConflict = errors.New("idempotency key already used for different content")

func lockChatRoom(ctx context.Context, tx pgx.Tx, ride string) error {
	_, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended($1,88426302))", ride)
	return err
}
func notifyChat(ctx context.Context, tx pgx.Tx, ride string) error {
	_, err := tx.Exec(ctx, "SELECT pg_notify('ridersync_chat_updates',$1)", ride)
	return err
}
func persistMessage(ctx context.Context, pool *pgxpool.Pool, msg ChatMessage, key string, audience ...[]chatRecipient) (ChatMessage, error) {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return ChatMessage{}, err
	}
	defer tx.Rollback(ctx)
	if err = lockChatRoom(ctx, tx, msg.RideID); err != nil {
		return ChatMessage{}, err
	}
	var optionalKey any
	if key != "" {
		optionalKey = key
	}
	var saved ChatMessage
	saved.ClientID = key
	err = tx.QueryRow(ctx, `INSERT INTO chat_schema.messages(id,ride_id,sender_id,sender_name,content,created_at,idempotency_key,metadata)
 VALUES($1,$2,$3,$4,$5,clock_timestamp(),$6,$7) ON CONFLICT(sender_id,ride_id,idempotency_key)
 DO UPDATE SET idempotency_key=EXCLUDED.idempotency_key RETURNING id,ride_id,sender_id,sender_name,content,created_at,sequence,metadata`, msg.ID, msg.RideID, msg.SenderID, msg.SenderName, msg.Content, optionalKey, msg.Metadata).
		Scan(&saved.ID, &saved.RideID, &saved.SenderID, &saved.SenderName, &saved.Content, &saved.Timestamp, &saved.Sequence, &saved.Metadata)
	if err != nil {
		return ChatMessage{}, err
	}
	if saved.Content != msg.Content || !sameMetadata(saved.Metadata, msg.Metadata) {
		return ChatMessage{}, errIdempotencyConflict
	}
	if saved.ID == msg.ID {
		ids := []string{}
		if len(audience) > 0 {
			for _, p := range audience[0] {
				if p.ID != msg.SenderID {
					ids = append(ids, p.ID)
				}
			}
		}
		if _, err = tx.Exec(ctx, `INSERT INTO chat_schema.message_recipients(message_id,user_id) SELECT $1,unnest($2::text[]) ON CONFLICT DO NOTHING`, saved.ID, ids); err != nil {
			return ChatMessage{}, err
		}
		if err = notifyChat(ctx, tx, msg.RideID); err != nil {
			return ChatMessage{}, err
		}
	}
	err = tx.QueryRow(ctx, `SELECT count(*),count(delivered_at),count(read_at) FROM chat_schema.message_recipients WHERE message_id=$1`, saved.ID).Scan(&saved.RecipientCount, &saved.DeliveredCount, &saved.ReadCount)
	if err != nil {
		return ChatMessage{}, err
	}
	if err = tx.Commit(ctx); err != nil {
		return ChatMessage{}, err
	}
	return saved, nil
}

const messageSelect = `SELECT m.id,m.ride_id,m.sender_id,m.sender_name,m.content,m.created_at,m.sequence,
 CASE WHEN m.sender_id=$2 THEN COALESCE(m.idempotency_key,'') ELSE '' END,
 m.metadata,m.pinned, COALESCE((SELECT jsonb_object_agg(emoji,users) FROM (SELECT emoji,jsonb_agg(user_id ORDER BY user_id) users FROM chat_schema.reactions WHERE message_id=m.id GROUP BY emoji) reactions),'{}'::jsonb),
 count(r.user_id)::int,count(r.delivered_at)::int,count(r.read_at)::int,
 COALESCE(bool_or(r.user_id=$2 AND r.delivered_at IS NOT NULL),false),COALESCE(bool_or(r.user_id=$2 AND r.read_at IS NOT NULL),false)
 FROM recent m LEFT JOIN chat_schema.message_recipients r ON r.message_id=m.id
 GROUP BY m.id,m.ride_id,m.sender_id,m.sender_name,m.content,m.created_at,m.sequence,m.idempotency_key,m.metadata,m.pinned ORDER BY m.sequence`

func scanChatMessage(row pgx.CollectableRow) (ChatMessage, error) {
	var m ChatMessage
	err := row.Scan(&m.ID, &m.RideID, &m.SenderID, &m.SenderName, &m.Content, &m.Timestamp, &m.Sequence, &m.ClientID, &m.Metadata, &m.Pinned, &m.Reactions, &m.RecipientCount, &m.DeliveredCount, &m.ReadCount, &m.DeliveredToMe, &m.ReadByMe)
	return m, err
}
func loadMessagePage(ctx context.Context, pool *pgxpool.Pool, ride, user string, before int64, beforeTime *time.Time, filters ...chatFilter) (messagePage, error) {
	// Read the clear boundary and page in one repeatable snapshot. The boundary is
	// returned so clients can discard older in-flight responses from other tabs.
	tx, err := pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return messagePage{}, err
	}
	defer tx.Rollback(ctx)
	var cutoff int64
	err = tx.QueryRow(ctx, `SELECT COALESCE((SELECT through_sequence FROM chat_schema.cleared_chats WHERE ride_id=$1 AND user_id=$2),0)`, ride, user).Scan(&cutoff)
	if err != nil {
		return messagePage{}, err
	}
	filter := chatFilter{}
	if len(filters) > 0 {
		filter = filters[0]
	}
	rows, err := tx.Query(ctx, `WITH recent AS (SELECT * FROM chat_schema.messages WHERE ride_id=$1 AND sequence>$3 AND ($4::bigint=0 OR sequence<$4) AND ($5::timestamptz IS NULL OR created_at<$5) AND ($6='' OR position(lower($6) in lower(content)) > 0) AND (NOT $7 OR pinned) ORDER BY sequence DESC LIMIT 51) `+messageSelect, ride, user, cutoff, before, beforeTime, filter.Query, filter.Pinned)
	if err != nil {
		return messagePage{}, err
	}
	messages, err := pgx.CollectRows(rows, scanChatMessage)
	if err != nil {
		return messagePage{}, err
	}
	if messages == nil {
		messages = []ChatMessage{}
	}
	more := len(messages) > 50
	if more {
		messages = messages[1:]
	}
	if err = tx.Commit(ctx); err != nil {
		return messagePage{}, err
	}
	return messagePage{Version: 2, RideID: ride, Messages: messages, Count: len(messages), HasMore: more, ClearedThrough: cutoff}, nil
}
func loadMessages(ctx context.Context, pool *pgxpool.Pool, ride string, before *time.Time) ([]ChatMessage, error) {
	page, err := loadMessagePage(ctx, pool, ride, "", 0, before)
	return page.Messages, err
}
func recordReceipts(ctx context.Context, pool *pgxpool.Pool, ride, user string, ids []string, state string) (int64, error) {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)
	command, err := tx.Exec(ctx, `UPDATE chat_schema.message_recipients r SET delivered_at=COALESCE(r.delivered_at,clock_timestamp()),read_at=CASE WHEN $4='read' THEN COALESCE(r.read_at,clock_timestamp()) ELSE r.read_at END
 FROM chat_schema.messages m WHERE r.message_id=m.id AND m.ride_id=$1 AND r.user_id=$2 AND m.id=ANY($3::text[]) AND (r.delivered_at IS NULL OR ($4='read' AND r.read_at IS NULL))`, ride, user, ids, state)
	if err != nil {
		return 0, err
	}
	changed := command.RowsAffected()
	if changed > 0 {
		if err = notifyChat(ctx, tx, ride); err != nil {
			return 0, err
		}
	}
	if err = tx.Commit(ctx); err != nil {
		return 0, err
	}
	return changed, nil
}
func clearChat(ctx context.Context, pool *pgxpool.Pool, ride, user string, ceiling ...int64) (int64, error) {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)
	if err = lockChatRoom(ctx, tx, ride); err != nil {
		return 0, err
	}
	var through int64
	limit := int64(9223372036854775807)
	if len(ceiling) > 0 {
		limit = ceiling[0]
	}
	err = tx.QueryRow(ctx, `INSERT INTO chat_schema.cleared_chats(ride_id,user_id,through_sequence) SELECT $1,$2,LEAST(COALESCE(max(sequence),0),$3) FROM chat_schema.messages WHERE ride_id=$1
	ON CONFLICT(ride_id,user_id) DO UPDATE SET through_sequence=GREATEST(chat_schema.cleared_chats.through_sequence,EXCLUDED.through_sequence) RETURNING through_sequence`, ride, user, limit).Scan(&through)
	if err != nil {
		return 0, err
	}
	if err = notifyChat(ctx, tx, ride); err != nil {
		return 0, err
	}
	if err = tx.Commit(ctx); err != nil {
		return 0, err
	}
	return through, nil
}
func loadUndelivered(ctx context.Context, pool *pgxpool.Pool, user string, rides []string) ([]ChatMessage, error) {
	rows, err := pool.Query(ctx, `SELECT m.id,m.ride_id,m.sender_id,m.sender_name,m.content,m.created_at,m.sequence FROM chat_schema.messages m
 JOIN chat_schema.message_recipients r ON r.message_id=m.id AND r.user_id=$1 AND r.delivered_at IS NULL
 LEFT JOIN chat_schema.cleared_chats c ON c.ride_id=m.ride_id AND c.user_id=$1
 WHERE m.ride_id=ANY($2::text[]) AND m.sequence>COALESCE(c.through_sequence,0) ORDER BY m.sequence LIMIT 100`, user, rides)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	messages := []ChatMessage{}
	for rows.Next() {
		var m ChatMessage
		if err = rows.Scan(&m.ID, &m.RideID, &m.SenderID, &m.SenderName, &m.Content, &m.Timestamp, &m.Sequence); err != nil {
			return nil, err
		}
		messages = append(messages, m)
	}
	return messages, rows.Err()
}

func loadReceiptStatus(ctx context.Context, pool *pgxpool.Pool, ride, user string, ids []string) ([]receiptStatus, error) {
	rows, err := pool.Query(ctx, `SELECT m.id,
 count(r.user_id)::int,count(r.delivered_at)::int,count(r.read_at)::int FROM chat_schema.messages m LEFT JOIN chat_schema.message_recipients r ON r.message_id=m.id WHERE m.ride_id=$1 AND m.sender_id=$2 AND m.id=ANY($3::text[]) GROUP BY m.id`, ride, user, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []receiptStatus{}
	for rows.Next() {
		var status receiptStatus
		if err = rows.Scan(&status.ID, &status.Recipients, &status.Delivered, &status.Read); err != nil {
			return nil, err
		}
		result = append(result, status)
	}
	return result, rows.Err()
}

func sameMetadata(a, b MessageMetadata) bool {
	a.Reply, b.Reply = nil, nil // reply previews are generated by the server
	x, _ := json.Marshal(a)
	y, _ := json.Marshal(b)
	return string(x) == string(y)
}

func priorMessage(ctx context.Context, user, ride, key string) (ChatMessage, bool, error) {
	if chatDB == nil {
		store.Lock()
		defer store.Unlock()
		store.pruneLocked(time.Now())
		m, ok := store.idempotency[user+"\x00"+ride+"\x00"+key]
		return store.withReceiptsLocked(m, user), ok, nil
	}
	rows, err := chatDB.Query(ctx, `WITH recent AS (SELECT * FROM chat_schema.messages WHERE ride_id=$1 AND sender_id=$2 AND idempotency_key=$3) `+messageSelect, ride, user, key)
	if err != nil {
		return ChatMessage{}, false, err
	}
	m, err := pgx.CollectOneRow(rows, scanChatMessage)
	if errors.Is(err, pgx.ErrNoRows) {
		return ChatMessage{}, false, nil
	}
	return m, err == nil, err
}
