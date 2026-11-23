package notification

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/suma/suma/server/internal/database"
	"gorm.io/gorm"
)

func (s *Service) Inbox(ctx context.Context, userID uint) (Inbox, error) {
	out, err := s.InboxPage(ctx, userID, "all", 1, 200)
	return out.Inbox, err
}

func (s *Service) InboxPage(ctx context.Context, userID uint, filter string, page, pageSize int) (InboxPage, error) {
	out := InboxPage{Inbox: Inbox{Items: []InboxEvent{}}, Page: page, PageSize: pageSize}
	unread := s.inboxRows(ctx, userID).Where("reads.event_id IS NULL")
	if err := unread.Count(&out.Unread).Error; err != nil {
		return out, err
	}
	rows := s.inboxRows(ctx, userID)
	switch filter {
	case "unread":
		rows = rows.Where("reads.event_id IS NULL")
		out.Total = out.Unread
	case "ongoing":
		rows = rows.Where("events.incident_key <> '' AND events.resolved_at IS NULL")
	}
	if filter != "unread" {
		if err := rows.Session(&gorm.Session{}).Count(&out.Total).Error; err != nil {
			return out, err
		}
	}
	items, err := s.readInboxRows(ctx, rows.Order("events.created_at DESC, events.id DESC").Offset((page-1)*pageSize).Limit(pageSize))
	if err == nil {
		out.Items = items
	}
	return out, err
}

func (s *Service) InboxEvent(ctx context.Context, userID uint, id string) (InboxEvent, error) {
	items, err := s.readInboxRows(ctx, s.inboxRows(ctx, userID).Where("events.id = ?", id).Limit(1))
	if err != nil {
		return InboxEvent{}, err
	}
	if len(items) == 0 {
		return InboxEvent{}, gorm.ErrRecordNotFound
	}
	return items[0], nil
}

func (s *Service) inboxRows(ctx context.Context, userID uint) *gorm.DB {
	return s.db.WithContext(ctx).Table("notification_events AS events").
		Joins("LEFT JOIN notification_reads AS reads ON reads.user_id = ? AND reads.event_id = events.id", userID)
}

func (s *Service) readInboxRows(ctx context.Context, query *gorm.DB) ([]InboxEvent, error) {
	var rows []struct {
		database.NotificationEvent
		WasRead bool
	}
	if err := query.Select("events.*, reads.event_id IS NOT NULL AS was_read").Scan(&rows).Error; err != nil {
		return nil, err
	}
	items := make([]InboxEvent, 0, len(rows))
	var failedTasks []string
	var failedItems []int
	for _, row := range rows {
		item := InboxEvent{Read: row.WasRead, Occurrences: row.Occurrences, LastOccurredAt: row.LastOccurredAt, ResolvedAt: row.ResolvedAt}
		if err := json.Unmarshal([]byte(row.DataJSON), &item.Event); err != nil {
			return nil, fmt.Errorf("decode stored notification %s: %w", row.ID, err)
		}
		item.ID = row.ID
		if item.TaskID != "" && (item.Type == "task.failed" || (item.Type == "cd.completed" && (item.Severity == "error" || item.Severity == "critical"))) {
			failedTasks = append(failedTasks, item.TaskID)
			failedItems = append(failedItems, len(items))
		}
		items = append(items, item)
	}
	if len(failedTasks) > 0 && s.deps.DeliveryFailures != nil {
		linked, err := s.deps.DeliveryFailures(ctx, failedTasks)
		if err != nil {
			s.error(fmt.Errorf("resolve notification delivery records: %w", err))
		} else {
			for _, i := range failedItems {
				items[i].DeliveryTaskID = linked[items[i].TaskID]
			}
		}
	}
	return items, nil
}
