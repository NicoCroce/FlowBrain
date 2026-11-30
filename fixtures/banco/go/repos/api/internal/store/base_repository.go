package store

import "database/sql"

// BaseRepository da lo común a los repositorios: el rastro de cambios en audit_log.
type BaseRepository struct {
	DB *sql.DB
}

func (r *BaseRepository) Audit(entityID int64, action string) error {
	_, err := r.DB.Exec("INSERT INTO audit_log (entity_id, action) VALUES ($1, $2)", entityID, action)
	return err
}

// Close por defecto solo deja constancia del cierre.
func (r *BaseRepository) Close(entityID int64) error {
	return r.Audit(entityID, "closed")
}
