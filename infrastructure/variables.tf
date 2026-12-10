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

variable "timestream_memory_retention_hours" {
  description = "Timestream memory store retention in hours"
  type        = number
  default     = 2
}

variable "timestream_magnetic_retention_days" {
  description = "Timestream magnetic store retention in days"
  type        = number
  default     = 30
}
