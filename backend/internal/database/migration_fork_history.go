package database

import (
	"fmt"

	"gorm.io/gorm"
)

// Released fork versions 110-114 overlap upstream. Only move an exact, contiguous
// fork history; the caller's migration transaction also rolls back this ledger edit.
func relocateForkMigrations(tx *gorm.DB) error {
	var rows []schemaMigration
	if err := tx.Where("version >= ?", 110).Order("version ASC").Find(&rows).Error; err != nil {
		return err
	}
	if len(rows) == 0 {
		return nil
	}
	var fork []migration
	for _, item := range schemaMigrations {
		if item.version >= 121 && item.version <= 125 {
			fork = append(fork, item)
		}
	}
	legacy := rows[0].Version == 110 && rows[0].Name == "admin_assistant"
	if !legacy {
		for _, row := range rows {
			for _, item := range fork {
				if row.Version < 121 && row.Name == item.name {
					return fmt.Errorf("mixed fork migration history at %d", row.Version)
				}
			}
		}
		return nil
	}
	if len(rows) > len(fork) {
		return fmt.Errorf("mixed or conflicting fork migration history")
	}
	for index, row := range rows {
		item := fork[index]
		if row.Version != int64(110+index) || row.Name != item.name || row.Checksum != item.checksum {
			return fmt.Errorf("invalid legacy fork migration %d", row.Version)
		}
	}
	for index := len(rows) - 1; index >= 0; index-- {
		result := tx.Model(&schemaMigration{}).Where("version = ?", rows[index].Version).Update("version", fork[index].version)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return fmt.Errorf("legacy fork migration changed concurrently")
		}
	}
	return nil
}
