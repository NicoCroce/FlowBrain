package legacy

import (
	"fmt"
	"strings"

	"example.com/biblioteca/internal/store"
)

// OverdueReport armaba el listado de préstamos vencidos para el mail semanal; ya no lo llama nadie.
func OverdueReport(repo *store.LoanRepository) (string, error) {
	loans, err := repo.ListOverdue()
	if err != nil {
		return "", err
	}
	var b strings.Builder
	for _, l := range loans {
		fmt.Fprintf(&b, "%d;%d;%d\n", l.ID, l.UserID, l.BookID)
	}
	return b.String(), nil
}
