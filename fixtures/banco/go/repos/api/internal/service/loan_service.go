package service

import (
	"example.com/biblioteca/internal/model"
	"example.com/biblioteca/internal/store"
)

type LoanService struct {
	loans *store.LoanRepository
	books *store.BookRepository
}

func NewLoanService(loans *store.LoanRepository, books *store.BookRepository) *LoanService {
	return &LoanService{loans: loans, books: books}
}

func (s *LoanService) Borrow(userID, bookID int64) (int64, error) {
	if err := s.books.Reserve(bookID); err != nil {
		// El libro ya está prestado: el pedido queda como reserva en espera.
		return 0, s.loans.AddHold(userID, bookID)
	}
	id, err := s.loans.Create(userID, bookID)
	if err != nil {
		return 0, err
	}
	return id, s.loans.Audit(id, "borrowed")
}

func (s *LoanService) Return(loanID int64) error {
	return s.loans.Close(loanID)
}

func (s *LoanService) Overdue() ([]model.Loan, error) {
	return s.loans.ListOverdue()
}
