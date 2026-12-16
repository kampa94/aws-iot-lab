variable "region" {
  description = "AWS region"
  type        = string
  default     = "eu-west-1"
}

variable "project" {
  description = "Project prefix for resource names"
  type        = string
  default     = "nexpressed"
}

variable "telemetry_ttl_days" {
  description = "Telemetry TTL in days for the DynamoDB table"
  type        = number
  default     = 30
}

variable "cognito_admin_email" {
  description = "Email of the seeded admin user in the Cognito user pool"
  type        = string
  default     = "admin@nexpressed.local"
}
