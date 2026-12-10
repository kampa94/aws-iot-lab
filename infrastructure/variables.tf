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

variable "thing_name" {
  description = "IoT thing name; must equal the emulator deviceId"
  type        = string
  default     = "nesxpressed-device-0001"
}

variable "telemetry_ttl_days" {
  description = "Telemetry TTL in days for the DynamoDB table"
  type        = number
  default     = 30
}
