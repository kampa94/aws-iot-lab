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

variable "telemetry_archive_retention_days" {
  description = "Days before S3 expires an archived telemetry object"
  type        = number
  default     = 365
}

variable "telemetry_archive_partition_start" {
  description = "First date of the Athena partition projection range (YYYY-MM-DD)"
  type        = string
  default     = "2026-12-01"
}

variable "temperature_alarm_threshold_c" {
  description = "Boiler temperature above which the overheating alarm fires"
  type        = number
  default     = 105
}

variable "cognito_admin_email" {
  description = "Email of the seeded admin user in the Cognito user pool"
  type        = string
  default     = "admin@nexpressed.local"
}

variable "rds_engine_version" {
  description = "PostgreSQL engine version for the onboard database"
  type        = string
  default     = "16.16"
}

variable "rds_instance_class" {
  description = "Instance class for the onboard database"
  type        = string
  default     = "db.t4g.micro"
}

variable "lambda_runtime" {
  description = "Runtime for the onboard hook Lambda function"
  type        = string
  default     = "nodejs22.x"
}

variable "lambda_timeout" {
  description = "Timeout in seconds for the onboard hook Lambda function"
  type        = number
  default     = 10
}
