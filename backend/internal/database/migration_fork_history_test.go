package database

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"gorm.io/gorm"
)

func forkHistoryDB(t *testing.T) *gorm.DB {
	t.Helper()
	if dsn := os.Getenv("CANVAS_TEST_POSTGRES_DSN"); dsn != "" {
		base, err := Open(Config{Driver: "postgres", DSN: dsn})
		if err != nil {
			t.Fatal(err)
		}
		baseSQL, _ := base.DB()
		schema := fmt.Sprintf("fork_history_%d", time.Now().UnixNano())
		if err := base.Exec(`CREATE SCHEMA "` + schema + `"`).Error; err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { base.Exec(`DROP SCHEMA "` + schema + `" CASCADE`); _ = baseSQL.Close() })
		testDSN, err := postgresDSNWithSearchPath(dsn, schema)
		if err != nil {
			t.Fatal(err)
		}
		db, err := Open(Config{Driver: "postgres", DSN: testDSN})
		if err != nil {
			t.Fatal(err)
		}
		connection, _ := db.DB()
		t.Cleanup(func() { _ = connection.Close() })
		t.Log("testing PostgreSQL migration history")
		return db
	}
	db, err := Open(Config{Driver: "sqlite", DSN: filepath.Join(t.TempDir(), "fork.db")})
	if err != nil {
		t.Fatal(err)
	}
	connection, _ := db.DB()
	t.Cleanup(func() { _ = connection.Close() })
	return db
}

func legacyForkRecords(count int) []schemaMigration {
	var rows []schemaMigration
	for _, item := range schemaMigrations {
		if item.version >= 121 && item.version < int64(121+count) {
			rows = append(rows, schemaMigration{Version: item.version - 11, Name: item.name, Checksum: item.checksum, AppliedAt: time.Date(2026, 11, 24, 1, 2, 3, 0, time.UTC)})
		}
	}
	return rows
}

func TestPublishedForkUpgradeAddsDiscoverAndMembership(t *testing.T) {
	db := forkHistoryDB(t)
	if err := db.AutoMigrate(&schemaMigration{}, &yingceSchemaMigration{}); err != nil {
		t.Fatal(err)
	}
	for _, item := range schemaMigrations {
		if item.version > 125 {
			continue
		}
		if err := item.apply(db); err != nil {
			t.Fatalf("baseline migration %d: %v", item.version, err)
		}
		if err := db.Create(&schemaMigration{Version: item.version, Name: item.name, Checksum: item.checksum, AppliedAt: time.Now()}).Error; err != nil {
			t.Fatal(err)
		}
	}
	for _, item := range yingceSchemaMigrations {
		if item.version > 5 {
			continue
		}
		if err := item.apply(db); err != nil {
			t.Fatal(err)
		}
		if err := db.Create(&yingceSchemaMigration{Version: item.version, Name: item.name, Checksum: item.checksum, AppliedAt: time.Now()}).Error; err != nil {
			t.Fatal(err)
		}
	}
	var before []schemaMigration
	if err := db.Order("version").Find(&before).Error; err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if err := MigrateSchema(db); err != nil {
			t.Fatal(err)
		}
	}
	var after []schemaMigration
	if err := db.Where("version <= 125").Order("version").Find(&after).Error; err != nil || !reflect.DeepEqual(before, after) {
		t.Fatalf("published ledger changed: %v", err)
	}
	var browser, membership yingceSchemaMigration
	var discover schemaMigration
	if err := db.First(&browser, "version = 5").Error; err != nil || browser.Name != "browser_agent_client_failures" {
		t.Fatalf("browser migration overwritten: %+v %v", browser, err)
	}
	if err := db.First(&membership, "version = 6").Error; err != nil || membership.Name != "membership_cards" {
		t.Fatalf("membership migration missing: %+v %v", membership, err)
	}
	if err := db.First(&discover, "version = 126").Error; err != nil || discover.Name != "discover_canvases" {
		t.Fatalf("discover migration missing: %+v %v", discover, err)
	}
	if err := RequireSchemaVersion(db); err != nil {
		t.Fatal(err)
	}
}

func TestForkHistoryUpgrade(t *testing.T) {
	for _, count := range []int{0, 1, 2, 3, 4, 5} {
		t.Run(fmt.Sprint(count), func(t *testing.T) {
			db := forkHistoryDB(t)
			if err := MigrateSchema(db); err != nil {
				t.Fatal(err)
			}
			if err := db.Where("version >= ?", 110).Delete(&schemaMigration{}).Error; err != nil {
				t.Fatal(err)
			}
			legacy := legacyForkRecords(count)
			if count > 0 {
				if err := db.Create(&legacy).Error; err != nil {
					t.Fatal(err)
				}
			} else {
				// A normal upstream v120 database also upgrades without ledger edits.
				for _, item := range schemaMigrations {
					if item.version < 110 || item.version > 120 {
						continue
					}
					if err := db.Create(&schemaMigration{Version: item.version, Name: item.name, Checksum: item.checksum, AppliedAt: time.Now()}).Error; err != nil {
						t.Fatal(err)
					}
				}
			}
			if err := MigrateSchema(db); err != nil {
				t.Fatal(err)
			}
			if err := MigrateSchema(db); err != nil {
				t.Fatal("repeat upgrade", err)
			}
			if err := RequireSchemaVersion(db); err != nil {
				t.Fatal(err)
			}
			for _, before := range legacy {
				var after schemaMigration
				if err := db.First(&after, "version = ?", before.Version+11).Error; err != nil {
					t.Fatal(err)
				}
				before.Version += 11
				if before.Version != after.Version || before.Name != after.Name || before.Checksum != after.Checksum || !before.AppliedAt.Equal(after.AppliedAt) {
					t.Fatalf("ledger metadata changed: %#v -> %#v", before, after)
				}
			}
		})
	}
}

func TestForkHistoryRejectsAmbiguousLedger(t *testing.T) {
	for _, kind := range []string{"checksum", "gap", "mixed", "target", "name"} {
		t.Run(kind, func(t *testing.T) {
			db := forkHistoryDB(t)
			if err := db.AutoMigrate(&schemaMigration{}); err != nil {
				t.Fatal(err)
			}
			rows := legacyForkRecords(3)
			switch kind {
			case "checksum":
				rows[1].Checksum = "tampered"
			case "gap":
				rows = append(rows[:1], rows[2:]...)
			case "mixed":
				rows[1].Name = "redeem_batch_limits_and_capability_pools"
			case "target":
				rows[2].Version = 121
			case "name":
				rows[0].Name = "cloud_agent_history_archives"
			}
			if err := db.Create(&rows).Error; err != nil {
				t.Fatal(err)
			}
			var before, after []schemaMigration
			db.Order("version").Find(&before)
			if err := db.Transaction(relocateForkMigrations); err == nil {
				t.Fatal("ambiguous ledger accepted")
			}
			db.Order("version").Find(&after)
			if !reflect.DeepEqual(before, after) {
				t.Fatal("failed migration modified ledger")
			}
		})
	}
}

func TestForkHistoryRelocationRollsBack(t *testing.T) {
	db := forkHistoryDB(t)
	if err := db.AutoMigrate(&schemaMigration{}); err != nil {
		t.Fatal(err)
	}
	rows := legacyForkRecords(5)
	if err := db.Create(&rows).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Order("version").Find(&rows).Error; err != nil {
		t.Fatal(err)
	}
	abort := errors.New("later migration failed")
	err := db.Transaction(func(tx *gorm.DB) error {
		if err := relocateForkMigrations(tx); err != nil {
			return err
		}
		return abort
	})
	if !errors.Is(err, abort) {
		t.Fatal(err)
	}
	var after []schemaMigration
	if err := db.Order("version").Find(&after).Error; err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(rows, after) {
		t.Fatal("relocation did not roll back")
	}
}
