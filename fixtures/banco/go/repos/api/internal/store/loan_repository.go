package store

import "example.com/biblioteca/internal/model"

type LoanRepository struct {
	BaseRepository
}

func (r *LoanRepository) Create(userID, bookID int64) (int64, error) {
	var id int64
	err := r.DB.QueryRow("INSERT INTO loans (user_id, book_id) VALUES ($1, $2) RETURNING id", userID, bookID).Scan(&id)
	return id, err
}

// Close redefine el de la base: cerrar un préstamo es marcar la devolución.
func (r *LoanRepository) Close(loanID int64) error {
	_, err := r.DB.Exec("UPDATE loans SET returned_at = NOW() WHERE id = $1", loanID)
	return err
}

func (r *LoanRepository) ListOverdue() ([]model.Loan, error) {
	rows, err := r.DB.Query("SELECT id, user_id, book_id FROM loans WHERE due_at < NOW() AND returned_at IS NULL")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var loans []model.Loan
	for rows.Next() {
		var l model.Loan
		if err := rows.Scan(&l.ID, &l.UserID, &l.BookID); err != nil {
			return nil, err
		}
		loans = append(loans, l)
	}
	return loans, rows.Err()
}

func (r *LoanRepository) AddHold(userID, bookID int64) error {
	_, err := r.DB.Exec("INSERT INTO holds (user_id, book_id) VALUES ($1, $2)", userID, bookID)
	return err
}
