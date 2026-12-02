{{- define "catalog.fullname" -}}{{ .Release.Name }}-{{ .Chart.Name }}{{- end }}
