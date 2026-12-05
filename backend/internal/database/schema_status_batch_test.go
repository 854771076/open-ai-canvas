package database

import (
	"path/filepath"
	"testing"
	"time"

	"gorm.io/gorm"
)

func newSchemaStatusLedger(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := Open(Config{Driver: "sqlite", DSN: filepath.Join(t.TempDir(), "ledger.db")})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, _ := db.DB()
	t.Cleanup(func() { _ = sqlDB.Close() })
	if err := db.AutoMigrate(&schemaMigration{}, &yingceSchemaMigration{}); err != nil {
		t.Fatal(err)
	}
	for _, item := range schemaMigrations {
		if err := db.Create(&schemaMigration{Version: item.version, Name: item.name, Checksum: item.checksum, AppliedAt: time.Now()}).Error; err != nil {
			t.Fatal(err)
		}
	}
	for _, item := range yingceSchemaMigrations {
		if err := db.Create(&yingceSchemaMigration{Version: item.version, Name: item.name, Checksum: item.checksum, AppliedAt: time.Now()}).Error; err != nil {
			t.Fatal(err)
		}
	}
	return db
}

func TestReadSchemaStatusBatchesLedgerQueries(t *testing.T) {
	db := newSchemaStatusLedger(t)
	queries := 0
	if err := db.Callback().Query().Before("gorm:query").Register("test:count-ledger-queries", func(*gorm.DB) { queries++ }); err != nil {
		t.Fatal(err)
	}
	status, err := ReadSchemaStatus(db)
	if err != nil || !status.Ready {
		t.Fatalf("schema status = %+v, error = %v", status, err)
	}
	if queries > 3 {
		t.Fatalf("schema verification made %d record queries; want at most 3 regardless of migration count", queries)
	}
}

func TestReadSchemaStatusStillValidatesEveryLedgerRecord(t *testing.T) {
	for _, tc := range []struct {
		name, change string
		wantError    bool
	}{
		{"missing-upstream", "DELETE FROM schema_migrations WHERE version = 2", true},
		{"corrupt-upstream", "UPDATE schema_migrations SET checksum = 'corrupt' WHERE version = 2", true},
		{"corrupt-local", "UPDATE yingce_schema_migrations SET name = 'corrupt' WHERE version = 1", true},
		{"missing-local", "DELETE FROM yingce_schema_migrations WHERE version = 1", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db := newSchemaStatusLedger(t)
			if err := db.Exec(tc.change).Error; err != nil {
				t.Fatal(err)
			}
			status, err := ReadSchemaStatus(db)
			if status.Ready || (err != nil) != tc.wantError {
				t.Fatalf("corrupt ledger accepted: status=%+v error=%v", status, err)
			}
		})
	}
}
