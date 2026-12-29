package main

import (
	"context"
	"errors"
	"log"
	"os"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/redis/go-redis/v9"
)

const requiredTables = "rides_schema.rides,rental_schema.bookings,events_schema.events,chat_schema.messages"

var deletionUnavailable = reject(503, "Account deletion is temporarily unavailable. All platform services must be ready before retrying.")

type owners map[string]bool

func (q *request) readyOwners() (owners, error) {
	configured, ok := os.LookupEnv("ACCOUNT_DELETION_REQUIRED_TABLES")
	if !ok {
		configured = requiredTables
	}
	required := map[string]bool{}
	for name := range strings.SplitSeq(configured, ",") {
		if table := strings.TrimSpace(name); table != "" {
			required[table] = true
		}
	}
	result := owners{}
	for _, owner := range []struct{ name, table, contract string }{
		{"rides", "rides_schema.rides", "rides_schema.lock_erasure_rooms_v1(uuid)"},
		{"rental", "rental_schema.bookings", "rental_schema.erase_account_v1(uuid,boolean)"},
		{"events", "events_schema.events", "events_schema.erase_account_v1(uuid,boolean)"},
		{"chat", "chat_schema.messages", "chat_schema.erase_account_v1(uuid,uuid[])"},
	} {
		var available, installed bool
		err := q.row("SELECT to_regprocedure($1) IS NOT NULL,to_regclass($2) IS NOT NULL", owner.contract, owner.table).Scan(&available, &installed)
		if err != nil || (!available && (required[owner.table] || installed)) {
			return nil, deletionUnavailable
		}
		delete(required, owner.table)
		result[owner.name] = available
	}
	var ready bool
	if result["rides"] {
		if q.row("SELECT rides_schema.erasure_ready_v1()").Scan(&ready) != nil || !ready {
			return nil, deletionUnavailable
		}
	}
	if q.authority {
		if !result["rides"] || q.row("SELECT has_function_privilege(to_regprocedure('rides_schema.lock_live_erasure_v1(uuid)'), 'EXECUTE')").Scan(&ready) != nil || !ready {
			return nil, deletionUnavailable
		}
	}
	for table := range required {
		if q.row("SELECT to_regclass($1) IS NOT NULL", table).Scan(&ready) != nil || !ready {
			return nil, deletionUnavailable
		}
	}
	return result, nil
}

func (q *request) adminDelete() (any, error) {
	id := q.r.PathValue("id")
	var email string
	err := q.row("SELECT email FROM users WHERE id=$1 FOR UPDATE", id).Scan(&email)
	if errors.Is(err, pgx.ErrNoRows) {
		var completed bool
		if err = q.row("SELECT EXISTS(SELECT FROM account_deletions WHERE user_id=$1)", id).Scan(&completed); err != nil {
			return nil, err
		}
		if completed {
			return nil, nil
		}
		return nil, reject(404, "User not found")
	}
	if err != nil {
		return nil, err
	}
	available, err := q.readyOwners()
	if err != nil {
		return nil, err
	}
	if err = q.clean(id, email, false, available); err != nil {
		return nil, err
	}
	if err = q.enqueue("account.deleted", object{"email": email, "userId": id, "deletedBy": "ADMIN", "time": time.Now().UTC()}); err != nil {
		return nil, err
	}
	if err = q.audit("ADMIN_ACCOUNT_DELETED", id, "Account deleted; notification queued"); err != nil {
		return nil, err
	}
	return nil, q.exec("DELETE FROM users WHERE id=$1", id)
}

type room struct {
	ID      string
	Whole   bool
	Members []string
}

// The SQL owner functions and account cascade share the caller's transaction.
// Only after all financial checks pass may Redis discard live positions.
func (q *request) clean(id, email string, repair bool, available owners) error {
	if err := q.exec("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", "account-deletion:"+id); err != nil {
		return err
	}
	var completed bool
	if err := q.row("SELECT EXISTS(SELECT FROM account_deletions WHERE user_id=$1)", id).Scan(&completed); err != nil || completed {
		return err
	}
	if err := q.exec("SELECT set_config('ridersync.account_cleanup',$1,true)", id); err != nil {
		return err
	}
	var rooms []room
	if q.authority {
		rows, err := q.db.Query(q.ctx, "SELECT room::text,whole_room,members::text[] FROM rides_schema.lock_live_erasure_v1($1)", id)
		if err != nil {
			return err
		}
		rooms, err = pgx.CollectRows(rows, pgx.RowToStructByPos[room])
		if err != nil {
			return err
		}
	}
	if available["chat"] {
		targets := "ARRAY[]::uuid[]"
		if available["rides"] {
			targets = "ARRAY(SELECT rides_schema.lock_erasure_rooms_v1($1))"
		}
		if err := q.exec("SELECT chat_schema.erase_account_v1($1,"+targets+")", id); err != nil {
			return err
		}
	}
	for _, owner := range []struct{ name, block, subject string }{
		{"rental", "Resolve active rental bookings before deleting this account.", "Rental affected by a previously deleted account"},
		{"events", "Resolve paid event tickets before deleting this account.", "Paid tickets affected by a previously deleted account"},
	} {
		if !available[owner.name] {
			continue
		}
		rows, err := q.db.Query(q.ctx, "SELECT ref::text FROM "+owner.name+"_schema.erase_account_v1($1,$2) AS ref", id, repair)
		if err != nil {
			return err
		}
		refs, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil {
			return err
		}
		if len(refs) > 0 && !repair {
			return reject(409, owner.block)
		}
		for _, ref := range refs {
			err = q.exec(`INSERT INTO support_cases(id,category,subject,reference,description)
 SELECT gen_random_uuid(),'DISPUTE',$1,$2,'An account was deleted before platform cleanup was available. Retained active rental or paid ticket records require administrator review.'
 WHERE NOT EXISTS(SELECT FROM support_cases WHERE category='DISPUTE' AND subject=$1 AND reference=$2)`, owner.subject, ref)
			if err != nil {
				return err
			}
		}
	}
	if err := q.exec("DELETE FROM otp_tokens WHERE email=$1", email); err != nil {
		return err
	}
	if err := q.exec("DELETE FROM outbox_events WHERE topic IN ('otp.requested','password.reset.requested','security.login') AND payload::jsonb->>'email'=$1", email); err != nil {
		return err
	}
	for _, target := range rooms {
		if err := q.erase(target); err != nil {
			return err
		}
	}
	policy := "cancel-unstarted-retain-history-v1"
	if repair {
		policy = "repair-legacy-retain-active-v1"
		if err := q.exec(`INSERT INTO audit_log(id,action,target_id,detail)
 VALUES(gen_random_uuid(),'ACCOUNT_DATA_RECONCILED',$1,'Legacy orphan data archived; retained financial records flagged for review')`, id); err != nil {
			return err
		}
	}
	return q.exec("INSERT INTO account_deletions(user_id,policy) VALUES($1,$2) ON CONFLICT DO NOTHING", id, policy)
}

var eraseRoom = redis.NewScript(`
if ARGV[1]=='room' then
 redis.call('DEL',KEYS[2],KEYS[3],KEYS[4],KEYS[5],KEYS[6],KEYS[7])
else
 redis.call('HDEL',KEYS[2],ARGV[5])
 redis.call('HDEL',KEYS[3],ARGV[5])
 redis.call('HDEL',KEYS[4],ARGV[5])
 redis.call('ZREM',KEYS[5],ARGV[5])
 redis.call('ZREM',KEYS[6],ARGV[5])
end
for i=5,#ARGV do
 local user=ARGV[i]
 local previous=redis.call('HGET',KEYS[1],user)
 if not previous or tonumber(previous)<tonumber(ARGV[2]) then
  redis.call('HSET',KEYS[1],user,ARGV[2])
 end
 local event=cjson.encode({ride_id=ARGV[4],user_id=user,timestamp=ARGV[3],speed_kmh=-1,latitude=0,longitude=0,revoked=true})
 redis.call('PUBLISH','ride:tracking:'..ARGV[4],event)
end
redis.call('EXPIRE',KEYS[1],86400)
return #ARGV-4`)

func (q *request) erase(target room) error {
	key := "ride:tracking:{" + target.ID + "}:"
	keys := []string{key + "fences", key + "latest", key + "seen", key + "sessions", key + "timestamps", key + "changes", key + "cursor"}
	mode := "member"
	if target.Whole {
		mode = "room"
	}
	now := time.Now().UTC().Truncate(time.Microsecond)
	args := []any{mode, now.UnixMicro(), now.Format(time.RFC3339Nano), target.ID}
	for _, member := range target.Members {
		args = append(args, member)
	}
	count, err := eraseRoom.Run(q.ctx, q.redis, keys, args...).Int()
	if err != nil || count != len(target.Members) {
		return deletionUnavailable
	}
	return nil
}

func (s *service) repairLoop(ctx context.Context) {
	timer := time.NewTimer(time.Minute)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
			q := &request{service: s, ctx: ctx, db: s.pool}
			if err := q.reconcile(); err != nil && !errors.Is(err, deletionUnavailable) {
				log.Printf("account repair deferred (%T)", err)
			}
			timer.Reset(10 * time.Minute)
		}
	}
}

func (q *request) reconcile() error {
	available, err := q.readyOwners()
	if err != nil {
		return err
	}
	if available["chat"] && available["rides"] {
		rows, err := q.db.Query(q.ctx, `SELECT c.room_id FROM chat_schema.erasure_rooms_v1 c WHERE NOT EXISTS
 (SELECT FROM rides_schema.erasure_rooms_v1 r WHERE r.room_id=c.room_id) ORDER BY c.room_id LIMIT 25`)
		if err != nil {
			return err
		}
		rooms, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil {
			return err
		}
		for _, id := range rooms {
			if err = q.exec("SELECT chat_schema.erase_room_v1($1) WHERE NOT EXISTS(SELECT FROM rides_schema.erasure_rooms_v1 WHERE room_id=$1)", id); err != nil {
				return err
			}
		}
	}
	var sources []string
	for _, name := range []string{"rental", "events", "chat"} {
		if available[name] {
			sources = append(sources, "SELECT user_id FROM "+name+"_schema.erasure_accounts_v1")
		}
	}
	if len(sources) == 0 {
		return nil
	}
	rows, err := q.db.Query(q.ctx, "SELECT DISTINCT refs.user_id::text FROM ("+strings.Join(sources, " UNION ALL ")+`) refs WHERE refs.user_id IS NOT NULL
 AND NOT EXISTS(SELECT FROM users u WHERE u.id=refs.user_id)
 AND NOT EXISTS(SELECT FROM account_deletions d WHERE d.user_id=refs.user_id) ORDER BY 1 LIMIT 25`)
	if err != nil {
		return err
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return err
	}
	for _, id := range ids {
		err = pgx.BeginFunc(q.ctx, q.pool, func(tx pgx.Tx) error {
			worker := &request{service: q.service, ctx: q.ctx, db: tx}
			var exists bool
			if err := worker.row("SELECT EXISTS(SELECT FROM users WHERE id=$1)", id).Scan(&exists); err != nil || exists {
				return err
			}
			return worker.clean(id, "", true, available)
		})
		if err != nil {
			log.Printf("legacy account repair deferred (%T)", err)
		}
	}
	return nil
}
