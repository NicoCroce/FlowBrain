variable "key" {
  type      = string
  default   = "secret-de-terraform"
  sensitive = true
}

variable "region" {
  type = string
}
