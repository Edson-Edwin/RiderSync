package event

import "time"

type ScheduleError struct {
	Field   string
	Message string
}

func (e *ScheduleError) Error() string { return e.Message }

// ValidateReschedule compares against the same version that the repository
// checks when saving. An unchanged instant can be sent with a different offset.
func (e *Event) ValidateReschedule(previous *Event, now time.Time) error {
	startChanged := !e.StartAt.Equal(previous.StartAt)
	endChanged := (e.EndAt == nil) != (previous.EndAt == nil) ||
		(e.EndAt != nil && previous.EndAt != nil && !e.EndAt.Equal(*previous.EndAt))
	statusChanged := e.Status != previous.Status
	if !startChanged && !endChanged && !statusChanged {
		return nil
	}

	live := previous.Status == StatusOngoing || (previous.Status == StatusPublished && !previous.StartAt.After(now))
	if previous.Status == StatusCancelled && (startChanged || endChanged) {
		field := "end_at"
		if startChanged {
			field = "start_at"
		}
		return &ScheduleError{field, "The schedule of a cancelled event cannot be changed."}
	}
	if live && startChanged {
		return &ScheduleError{"start_at", "Start cannot change after the event has begun."}
	}
	if live && endChanged && e.EndAt != nil && !e.EndAt.After(now) && e.Status != StatusCompleted {
		return &ScheduleError{"end_at", "Choose a future end for an event in progress."}
	}

	if statusChanged {
		if e.Status == "" {
			return &ScheduleError{"status", "Choose a valid event status."}
		}
		if previous.Status == StatusCancelled && e.Status != StatusDeleted {
			return &ScheduleError{"status", "A cancelled event cannot be reopened."}
		}
		if previous.Status == StatusCompleted && (e.Status == StatusDraft || e.Status == StatusPublished || e.Status == StatusOngoing) {
			return &ScheduleError{"status", "Closed events cannot be reopened."}
		}
		if live && e.Status == StatusDraft {
			return &ScheduleError{"status", "An event that has begun cannot return to draft."}
		}
		if e.Status == StatusOngoing && e.StartAt.After(now) {
			return &ScheduleError{"start_at", "An ongoing event must have already started."}
		}
	}

	if previous.Status == StatusCompleted || e.Status == StatusCompleted {
		if e.StartAt.After(now) {
			return &ScheduleError{"start_at", "A completed event must have started in the past."}
		}
		if e.EndAt != nil && e.EndAt.After(now) {
			return &ScheduleError{"end_at", "A completed event must have ended in the past."}
		}
	}
	if (previous.Status == StatusDraft || (previous.Status == StatusPublished && !live)) &&
		(startChanged || endChanged) && !e.StartAt.After(now) {
		return &ScheduleError{"start_at", "Choose a future start for an upcoming event."}
	}
	if statusChanged && e.Status == StatusPublished && !e.StartAt.After(now) {
		return &ScheduleError{"start_at", "Choose a future start before publishing this event."}
	}
	return nil
}
