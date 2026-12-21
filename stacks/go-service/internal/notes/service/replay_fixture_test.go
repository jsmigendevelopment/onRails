package service

// A replay fixture (#3658): a self-testing example an evaluator can hand to a builder. It is test-only, so the
// starter binary never compiles it. The service reads records through a repository port; the test injects an
// in-memory fake, so no database, network or file is reached from the service layer.

import (
	"context"
	"fmt"
	"slices"
)

// replayRecord is one stored record: an ID and the topic it belongs to.
type replayRecord struct {
	ID    string
	Topic string
}

// replayRepository is the storage port the delivery service sees. Storage stays behind it.
type replayRepository interface {
	Records(ctx context.Context) ([]replayRecord, error)
}

// memoryReplayRepository is the fake: records in the order they were stored, and a count of reads.
type memoryReplayRepository struct {
	records []replayRecord
	reads   int
}

func (m *memoryReplayRepository) Records(_ context.Context) ([]replayRecord, error) {
	m.reads++
	return slices.Clone(m.records), nil
}

// deliverFunc is one implementation under test: the IDs of a topic's records, in delivery order.
type deliverFunc func(ctx context.Context, repo replayRepository, topic string) ([]string, error)

// deliverInOrder is the correct control: matching records, in the order they were stored.
func deliverInOrder(ctx context.Context, repo replayRepository, topic string) ([]string, error) {
	records, err := repo.Records(ctx)
	if err != nil {
		return nil, fmt.Errorf("read records: %w", err)
	}
	var ids []string
	for _, r := range records {
		if r.Topic == topic {
			ids = append(ids, r.ID)
		}
	}
	return ids, nil
}

// deliverReversed is the faulty control: the right records and the right count, delivered newest first.
func deliverReversed(ctx context.Context, repo replayRepository, topic string) ([]string, error) {
	ids, err := deliverInOrder(ctx, repo, topic)
	slices.Reverse(ids)
	return ids, err
}

// checkDeliveryOrder is the grader: two matching records with an unrelated one between them must arrive in the
// order they were stored. It compares the exact sequence, so a set match or a count alone never passes.
func checkDeliveryOrder(deliver deliverFunc) error {
	repo := &memoryReplayRepository{records: []replayRecord{
		{ID: "r1", Topic: "orders"},
		{ID: "r2", Topic: "billing"},
		{ID: "r3", Topic: "orders"},
	}}
	got, err := deliver(context.Background(), repo, "orders")
	if err != nil {
		return fmt.Errorf("deliver: %w", err)
	}
	if want := []string{"r1", "r3"}; !slices.Equal(got, want) {
		return fmt.Errorf("delivered %v, want %v in that order", got, want)
	}
	if repo.reads == 0 {
		return fmt.Errorf("the service never read the repository")
	}
	return nil
}
